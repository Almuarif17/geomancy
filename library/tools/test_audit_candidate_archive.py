#!/usr/bin/env python3
import csv, hashlib, json, subprocess, sys, tempfile, unittest
from pathlib import Path

TOOL=Path(__file__).with_name('audit_candidate_archive.py')

class CandidateArchiveAuditTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.root=Path(self.tmp.name)
        self.registry=self.root/'works.jsonl'
        self.registry.write_text(json.dumps({'id':'work_a','aliases':['source-a'],'licence_bucket':'A','disposition':'full'})+'\n',encoding='utf-8')
        self.input=self.root/'records.jsonl'
        self.rows=[
            {'id':'A-1','category':'house','topic_key':'house:01','subtopic':'general','work_id':'source-a','work_title':'Work A','author':'Author A','year':1591,'language':'en','locator':{'line':14,'chapter':'I'},'quote_raw':'quotation','quote_clean':'clean','quote_english':'translation','claim':'claim','reasoning_note':'note','tags':['house:01'],'status':'raw','transcription_confidence':'high','reject_reason':'','notes':'','techniques':['consent'],'technique_family':['agreement'],'question_kinds':['query'],'derived_from':[],'superseded_by':[]},
            {'id':'A-2','category':'house','topic_key':'house:01','subtopic':'derived example','work_id':'source-a','work_title':'Work A','author':'Author A','year':1591,'language':'en','locator':{'line':15},'quote_raw':'separate example','claim':'derived claim','status':'derived','derived_from':[]}
        ]
        self.input.write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in self.rows),encoding='utf-8')
        self.out=self.root/'out'
    def tearDown(self): self.tmp.cleanup()
    def run_tool(self):
        return subprocess.run([sys.executable,str(TOOL),'--input',str(self.input),'--registry',str(self.registry),'--out-dir',str(self.out)],capture_output=True,text=True)
    def test_exports_nested_values_and_exact_alias_match_without_mutation(self):
        before=self.input.read_bytes(); result=self.run_tool()
        self.assertEqual(result.returncode,2) # derived row is intentionally missing lineage
        self.assertEqual(self.input.read_bytes(),before)
        report=json.loads((self.out/'candidate-audit.json').read_text())
        self.assertEqual(report['rows'],2);self.assertEqual(report['registry_exact_or_alias_matches'],1)
        self.assertEqual(report['blockers']['derived_missing_lineage'],1)
        with (self.out/'by-category'/('house--'+hashlib.sha256(b'house').hexdigest()+'.csv')).open(encoding='utf-8-sig',newline='') as f: row=next(csv.DictReader(f))
        self.assertEqual(row['id'],'A-1');self.assertEqual(json.loads(row['locator']),self.rows[0]['locator'])
        with (self.out/'work-crosswalk.csv').open(encoding='utf-8-sig',newline='') as f: cross=next(csv.DictReader(f))
        self.assertEqual(cross['candidate_work_id'],'source-a');self.assertEqual(cross['alias_registry_id'],'work_a')
    def test_missing_or_nonstring_record_id_is_a_blocker(self):
        row=dict(self.rows[0]);row.pop('id')
        self.input.write_text(json.dumps(row)+'\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,2)
        report=json.loads((self.out/'candidate-audit.json').read_text())
        self.assertEqual(report['blockers']['missing_or_invalid_ids'],1)
        self.assertEqual(report['blockers']['nonrejected_records_missing_required_fields'],1)
    def test_nonstring_record_id_is_a_blocker(self):
        row=dict(self.rows[0]);row['id']=123
        self.input.write_text(json.dumps(row)+'\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,2)
        report=json.loads((self.out/'candidate-audit.json').read_text())
        self.assertEqual(report['blockers']['missing_or_invalid_ids'],1)
    def test_nonstring_lineage_reference_is_a_blocker(self):
        row=dict(self.rows[1]);row['derived_from']=[123]
        self.input.write_text(json.dumps(row)+'\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,2)
        report=json.loads((self.out/'candidate-audit.json').read_text())
        self.assertEqual(report['blockers']['invalid_lineage_references'],1)
    def test_category_names_do_not_collide_and_csv_formulas_are_neutralized(self):
        first=dict(self.rows[0],id='A-3',category='A B',quote_raw='=1+1')
        first['=DANGEROUS_HEADER']='ordinary value'
        second=dict(self.rows[0],id='A-4',category='A-B',quote_raw='\t=1+1')
        self.input.write_text(json.dumps(first)+'\n'+json.dumps(second)+'\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        report=json.loads((self.out/'candidate-audit.json').read_text())
        paths=list((self.out/'by-category').glob('*.csv'))
        self.assertEqual(len(paths),2);self.assertEqual(len(set(report['csv_exports'])),2)
        values=[]
        for path in paths:
            with path.open(encoding='utf-8-sig',newline='') as f:
                reader=csv.DictReader(f)
                values.append(next(reader)['quote_raw'])
                if path.name.startswith('a-b--'):
                    self.assertIn("'=DANGEROUS_HEADER",reader.fieldnames)
        self.assertIn("'=1+1",values);self.assertIn("'\t=1+1",values)
        self.assertEqual(self.input.read_text().count('=1+1'),2) # canonical JSONL remains unchanged
    def test_duplicate_ids_are_blockers(self):
        self.input.write_text(json.dumps(self.rows[0])+'\n'+json.dumps(self.rows[0])+'\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,2)
        report=json.loads((self.out/'candidate-audit.json').read_text());self.assertEqual(report['blockers']['duplicate_ids'],1)
    def test_malformed_input_fails_without_a_report(self):
        self.input.write_text('{bad json}\n',encoding='utf-8')
        result=self.run_tool();self.assertEqual(result.returncode,1)
        self.assertIn('malformed',result.stderr)

if __name__=='__main__': unittest.main()
