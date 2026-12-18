#!/usr/bin/env python3
"""Read-only intake audit for an external geomancy JSONL candidate archive.

This is a staging/report tool only. It never copies records into kb/, corpus/, or
library/dataset/, never guesses registry matches, never alters status/licence, and
never emits source text into the summary report. CSVs are review aids; JSONL remains
canonical. CSV filenames are hash-disambiguated and formula-like headers and cells are prefixed with
an apostrophe for spreadsheet safety; CSV values are therefore a sanitized view, not a
byte-for-byte replacement. Uses Python standard library only.

Usage:
  python3 library/tools/audit_candidate_archive.py \
    --input /secure/path/records-v92-5389.jsonl \
    --registry registry/works.jsonl \
    --out-dir /tmp/tellus-v92-audit
Exit: 0 = no detected blockers; 1 = unreadable/malformed input; 2 = review blockers.
"""
from __future__ import annotations
import argparse, csv, hashlib, json, re, sys
from collections import Counter, defaultdict
from pathlib import Path

REQUIRED = ('id','category','topic_key','work_id','work_title','author','language','locator','quote_raw','claim','status')
KNOWN_STATUS = {'raw','translated','derived','rejected','verified','flagged'}


def sha256(path: Path) -> str:
    h=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''): h.update(block)
    return h.hexdigest()


def values(v):
    if v is None or v == '': return []
    return v if isinstance(v,list) else [v]


def csv_cell(v):
    if v is None: return ''
    text=json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':')) if isinstance(v,(dict,list)) else str(v)
    # Prevent spreadsheet formula execution. Canonical JSONL is unchanged; CSV is a review surface.
    if re.match(r'^[\s\x00-\x1f]*[=+\-@]',text): return "'"+text
    return text


def load_registry(path: Path):
    ids=set(); aliases={}
    if not path.exists(): raise ValueError(f'registry file not found: {path}')
    with path.open(encoding='utf-8') as f:
        for line_no,line in enumerate(f,1):
            if not line.strip(): continue
            try: row=json.loads(line)
            except Exception as e: raise ValueError(f'invalid registry JSONL at line {line_no}: {e}')
            if not isinstance(row,dict) or not row.get('id'): raise ValueError(f'registry line {line_no} has no id')
            ids.add(str(row['id']))
            for alias in row.get('aliases') or []: aliases[str(alias)]=str(row['id'])
    return ids,aliases


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input',required=True,type=Path)
    ap.add_argument('--registry',required=True,type=Path)
    ap.add_argument('--out-dir',required=True,type=Path)
    a=ap.parse_args()
    if not a.input.is_file(): print(f'ERROR input not found: {a.input}',file=sys.stderr); return 1
    try: registry_ids,aliases=load_registry(a.registry)
    except Exception as e: print(f'ERROR {e}',file=sys.stderr); return 1
    rows=[]; ids=set(); duplicate_ids=[]; malformed=[]; missing_fields=[]; invalid_ids=[]
    nonrejected_missing=[]
    statuses=Counter(); categories=Counter(); topics=Counter(); work_counts=Counter(); work_example={}
    derived_missing=[]; lineage_unresolved=[]; superseded_unresolved=[]; invalid_lineage_refs=[]; invalid_superseded_refs=[]
    try:
        with a.input.open(encoding='utf-8') as f:
            for line_no,line in enumerate(f,1):
                if not line.strip(): malformed.append({'line':line_no,'error':'blank line'}); continue
                try: row=json.loads(line)
                except Exception as e: malformed.append({'line':line_no,'error':str(e)}); continue
                if not isinstance(row,dict): malformed.append({'line':line_no,'error':'expected JSON object'}); continue
                rows.append(row)
                raw_id=row.get('id')
                id_valid=isinstance(raw_id,str) and bool(raw_id.strip()) and raw_id==raw_id.strip()
                rid=raw_id if id_valid else ''
                if not id_valid: invalid_ids.append({'line':line_no,'value_type':type(raw_id).__name__})
                elif rid in ids: duplicate_ids.append({'line':line_no,'id':rid})
                if id_valid: ids.add(rid)
                miss=[k for k in REQUIRED if row.get(k) in ('',None,[])]
                if not id_valid and 'id' not in miss: miss.append('id (must be a non-empty, trimmed string)')
                status=str(row.get('status','<missing>')); statuses[status]+=1
                if miss:
                    item={'line':line_no,'id':rid,'fields':miss}
                    missing_fields.append(item)
                    if status!='rejected': nonrejected_missing.append(item)
                categories[str(row.get('category','<missing>'))]+=1
                topics[str(row.get('topic_key','<missing>'))]+=1
                wid=str(row.get('work_id','<missing>')); work_counts[wid]+=1
                work_example.setdefault(wid,row)
                if status=='derived' and not values(row.get('derived_from')):
                    derived_missing.append({'line':line_no,'id':rid,'work_id':wid})
        # Check record-to-record pointers only after all IDs have been read.
        for row in rows:
            rid=row.get('id') if isinstance(row.get('id'),str) else ''
            for ref in values(row.get('derived_from')):
                if not isinstance(ref,str) or not ref.strip():
                    invalid_lineage_refs.append({'id':rid,'reference_type':type(ref).__name__})
                elif ref not in ids:
                    lineage_unresolved.append({'id':rid,'reference':ref})
            for ref in values(row.get('superseded_by')):
                if not isinstance(ref,str) or not ref.strip():
                    invalid_superseded_refs.append({'id':rid,'reference_type':type(ref).__name__})
                elif ref not in ids:
                    superseded_unresolved.append({'id':rid,'reference':ref})
    except Exception as e: print(f'ERROR reading candidate: {e}',file=sys.stderr); return 1
    if malformed:
        print(f'ERROR: {len(malformed)} malformed/blank JSONL lines; first={malformed[0]}',file=sys.stderr); return 1

    a.out_dir.mkdir(parents=True,exist_ok=True)
    # Safe one-file-per-category CSV review exports. Preserve all keys and encode nested values as JSON.
    all_fields=[]
    for r in rows:
        for k in r:
            if k not in all_fields: all_fields.append(k)
    by_cat=defaultdict(list)
    for r in rows: by_cat[str(r.get('category','uncategorized'))].append(r)
    csv_counts={}
    csv_dir=a.out_dir/'by-category';csv_dir.mkdir(exist_ok=True)
    for category,group in sorted(by_cat.items()):
        slug=re.sub(r'[^a-z0-9]+','-',category.lower()).strip('-') or 'uncategorized'
        slug=slug[:40]
        suffix=hashlib.sha256(category.encode('utf-8')).hexdigest()
        path=csv_dir/(slug+'--'+suffix+'.csv')
        with path.open('w',encoding='utf-8-sig',newline='') as f:
            w=csv.DictWriter(f,fieldnames=all_fields,extrasaction='ignore')
            # Field names come from untrusted JSON keys too; sanitize the emitted header row.
            csv.writer(f).writerow([csv_cell(k) for k in all_fields])
            for row in group:w.writerow({k:csv_cell(row.get(k)) for k in all_fields})
        csv_counts[path.name]=len(group)

    # Crosswalk contains IDs/counts/examples only: no record quotation or claim text.
    cross=a.out_dir/'work-crosswalk.csv'
    with cross.open('w',encoding='utf-8-sig',newline='') as f:
        fields=['candidate_work_id','record_count','title_example','author_example','year_example','exact_registry_id','alias_registry_id','reviewed_target_registry_id','verified_edition','licence_bucket_A_B_C','disposition_full_summarize_cite_drop','rights_evidence','reviewer','review_status','notes']
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader()
        for wid,count in sorted(work_counts.items()):
            ex=work_example[wid]
            crossrow={'candidate_work_id':wid,'record_count':count,'title_example':ex.get('work_title',''),'author_example':ex.get('author',''),'year_example':ex.get('year',''),'exact_registry_id':wid if wid in registry_ids else '', 'alias_registry_id':aliases.get(wid,''),'review_status':'needs-human-review','notes':'Do not infer mapping, edition or rights from title alone.'}
            w.writerow({k:csv_cell(v) for k,v in crossrow.items()})

    unknown=sorted(w for w in work_counts if w not in registry_ids and w not in aliases)
    report={
      'tool':'audit_candidate_archive.py','input_name':a.input.name,'input_sha256':sha256(a.input),
      'registry_name':a.registry.name,'registry_sha256':sha256(a.registry),
      'rows':len(rows),'unique_ids':len(ids),'invalid_or_missing_ids':invalid_ids,'duplicate_ids':duplicate_ids,
      'status_counts':dict(sorted(statuses.items())),'unknown_statuses':sorted(set(statuses)-KNOWN_STATUS),
      'category_counts':dict(sorted(categories.items())),'topic_key_count':len(topics),
      'work_id_count':len(work_counts),'registry_exact_or_alias_matches':len(work_counts)-len(unknown),
      'unregistered_work_ids':unknown,'derived_records_missing_derived_from':derived_missing,
      'derived_from_targets_not_in_snapshot':lineage_unresolved,'invalid_derived_from_references':invalid_lineage_refs,
      'superseded_by_targets_not_in_snapshot':superseded_unresolved,'invalid_superseded_by_references':invalid_superseded_refs,
      'missing_required_fields':missing_fields,'missing_required_fields_on_nonrejected_records':nonrejected_missing,
      'csv_exports':csv_counts,
      'blockers':{
        'missing_or_invalid_ids':len(invalid_ids),'duplicate_ids':len(duplicate_ids),'unknown_statuses':len(set(statuses)-KNOWN_STATUS),'unregistered_work_ids':len(unknown),
        'derived_missing_lineage':len(derived_missing),'invalid_lineage_references':len(invalid_lineage_refs),'unresolved_lineage_refs':len(lineage_unresolved),
        'invalid_supersession_references':len(invalid_superseded_refs),'unresolved_supersession_refs':len(superseded_unresolved),
        'nonrejected_records_missing_required_fields':len(nonrejected_missing)
      },
      'policy':'Audit only. No source text is copied into the report; no repository/runtime files are modified. Unknown work IDs, missing derived links and rights gaps block promotion. CSV is non-canonical.'
    }
    (a.out_dir/'candidate-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'rows':report['rows'],'unique_ids':report['unique_ids'],'status_counts':report['status_counts'],'work_id_count':report['work_id_count'],'registered_work_ids':report['registry_exact_or_alias_matches'],'blockers':report['blockers'],'audit_dir':str(a.out_dir)},ensure_ascii=False,indent=2))
    return 2 if any(report['blockers'].values()) else 0

if __name__=='__main__': raise SystemExit(main())
