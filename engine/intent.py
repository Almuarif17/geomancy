#!/usr/bin/env python3
"""Conservative, deterministic question-intent routing.

This layer proposes a geomantic topic and an answer shape; it never decides either for the reader.
It deliberately abstains instead of treating a single keyword as an understood question.
"""
from __future__ import annotations

import re
from typing import Any

# Only keys present in kb/houses.yaml are routable. Phrases are curated triggers, not a semantic model.
TOPIC_PHRASES: dict[str, tuple[str, ...]] = {
    "marriage": ("marriage", "marry", "married", "partner", "spouse", "relationship", "trust between us", "faithful", "faithfulness"),
    "love_partner": ("love", "romance", "dating", "lover"),
    "wealth_money": ("saving", "savings", "money", "wealth", "finance", "financial", "budget", "debt", "pay my debt", "income", "salary", "combine our savings"),
    "job_livelihood": ("job", "jobs", "work", "employment", "livelihood", "workplace", "accept the job", "new job"),
    "career_rank": ("career", "promotion", "rank", "reputation", "professional standing"),
    "children": ("children", "child", "son", "daughter", "my son", "my daughter"),
    "pregnancy": ("pregnancy", "pregnant", "conceive", "with child"),
    "health": ("health", "my body", "my wellbeing"),
    "illness": ("illness", "disease", "sick", "sickness", "medical condition", "recover from"),
    "death": ("death", "die", "dying", "life expectancy"),
    "property_land": ("property", "land", "house", "home", "moving house", "move house", "buy a house", "sell my house", "rent a home"),
    "inheritance": ("inheritance", "inherit", "estate", "legacy"),
    "travel_journey": ("travel", "journey", "trip", "voyage", "move abroad", "long journey", "short journey"),
    "studies": ("study", "studies", "school", "education", "exam", "university", "book I am reading"),
    "servants_workers": ("employee", "employees", "worker", "workers", "servant", "staff", "coworker", "small animals"),
    "lawsuit": ("lawsuit", "legal case", "court case", "legal dispute", "litigation", "sue", "contract dispute"),
    "enemies_obstruction": ("enemy", "enemies", "opposition", "obstacle", "obstruction", "hidden enemy"),
    "imprisonment_absent": ("prison", "imprisoned", "confinement", "missing person", "absent person", "return home"),
    "lost_things": ("lost item", "lost thing", "stolen", "theft", "missing object"),
    "news_message": ("news", "message", "letter", "reply", "communication"),
    "friends": ("friend", "friends", "friendship"),
    "animals": ("animal", "animals", "horse", "cattle", "pet", "livestock"),
}

# Answer shape is orthogonal to topic/house. A chart's topic focus must not be guessed from the verb.
GOAL_PHRASES: dict[str, tuple[str, ...]] = {
    "decision": ("should i", "should we", "ought i", "is it wise", "would it be wise", "good idea to", "is it safe to"),
    "timing": ("when", "how long", "what month", "which month", "what day", "how soon"),
    "location": ("where", "which direction", "what place"),
    "identity": ("who", "which person", "who is the"),
    "feasibility": ("can i", "can we", "is it possible", "possible to", "able to"),
    "cause": ("why", "what caused", "how did this happen"),
    "outcome": ("will i", "will we", "will it", "will they", "will he", "will she", "whether", "what will happen", "does it happen", "shall i", "shall we"),
    "description": ("what does", "what is", "what are", "how should i understand", "what is the meaning"),
}

EXPLICIT_EXCLUSION = re.compile(
    r"\b(?:(?:do|does|did)\s+not\s+(?:ask|mean|want)\s+(?:about\s+)?|"
    r"(?:not|isn't|aren't|wasn't|weren't)\s+(?:(?:a|an|the|about|interested\s+in|focused\s+on)\s+)?)$",
    re.I,
)
CLAUSE_SPLIT = re.compile(r"[.!?;\n]+|\b(?:but|however|instead|rather than|except)\b", re.I)


def _clauses(text: str) -> list[tuple[int, int, str]]:
    out, start = [], 0
    for match in CLAUSE_SPLIT.finditer(text):
        if text[start:match.start()].strip():
            out.append((start, match.start(), text[start:match.start()]))
        start = match.end()
    if text[start:].strip():
        out.append((start, len(text), text[start:]))
    return out


def _topic_matches(text: str) -> dict[str, list[tuple[int, int, str, bool]]]:
    matches: dict[str, list[tuple[int, int, str, bool]]] = {}
    clauses = _clauses(text)
    # Word boundaries stop substring accidents (e.g. "work" in "homework").
    for topic, phrases in TOPIC_PHRASES.items():
        for phrase in sorted(phrases, key=lambda p: (-len(p.split()), -len(p))):
            pattern = re.compile(r"(?<![\w])" + re.escape(phrase) + r"(?![\w])", re.I)
            for m in pattern.finditer(text):
                clause = next(((a, b, s) for a, b, s in clauses if a <= m.start() < b), (0, len(text), text))
                prefix = text[clause[0]:m.start()]
                # Suppress only an explicit exclusion ("not a marriage question"), not a
                # negative circumstance such as "no money" that is itself the concern.
                negated = bool(EXPLICIT_EXCLUSION.search(prefix))
                matches.setdefault(topic, []).append((m.start(), m.end(), phrase, negated))
                # one match per phrase suffices; retain multiple distinct expressions for explanation/audit.
    return matches


def _answer_goals(text: str) -> list[str]:
    """Infer only the leading answer shape of each clause, not every later verb cue.

    For example, "When should I move?" is primarily a timing question; the embedded "should I"
    must not turn it into a mixed decision question. Distinct explicitly split clauses can still
    surface multiple goals for clarification.
    """
    found = []
    for _, _, clause in _clauses(text):
        hits = []
        for goal, phrases in GOAL_PHRASES.items():
            for phrase in phrases:
                match = re.search(r"(?<![\w])" + re.escape(phrase) + r"(?![\w])", clause, re.I)
                if match:
                    hits.append((match.start(), goal))
        if hits:
            earliest = min(start for start, _ in hits)
            found.extend(goal for start, goal in hits if start == earliest)
    return list(dict.fromkeys(found))


def _goal_fields(text: str | None) -> tuple[str, list[str]]:
    goals = _answer_goals(text or "")
    return (goals[0] if len(goals) == 1 else
            "needs_clarification" if len(goals) > 1 else "general", goals)


def route_question(question: str | None = None, confirmed_topic: str | None = None, *,
                   topics: dict[str, int], labels: dict[str, str]) -> dict[str, Any]:
    """Return a stable intent object. Raw wording is analyzed in memory and never echoed back.

    A caller-selected `confirmed_topic` always wins, even when the wording contains other keywords.
    A single wording match is merely `suggested`; multiple domains require reader confirmation.
    """
    answer_goal, goal_candidates = _goal_fields(question)
    if confirmed_topic is not None:
        if not isinstance(confirmed_topic, str) or confirmed_topic not in topics:
            raise ValueError("unknown confirmed topic")
        return {"state": "confirmed", "topic": confirmed_topic, "focus_house": topics[confirmed_topic],
                "label": labels.get(confirmed_topic, confirmed_topic.replace("_", " ")),
                "candidates": [], "answer_goal": answer_goal,
                "answer_goal_candidates": goal_candidates}
    if not question or not question.strip():
        return {"state": "general", "topic": None, "focus_house": None,
                "label": "general reading", "candidates": [], "answer_goal": "general",
                "answer_goal_candidates": []}

    text = re.sub(r"\s+", " ", question).strip()
    matched = _topic_matches(text)
    candidates = []
    for topic, hits in matched.items():
        if not any(not hit[3] for hit in hits) or topic not in topics:
            continue
        candidates.append({"topic": topic, "label": labels.get(topic, topic.replace("_", " ")),
                           "focus_house": topics[topic]})
    # Neutral ordering: the rule set does not rank a multi-topic match by confidence.
    candidates.sort(key=lambda candidate: candidate["topic"])
    result = {"topic": None, "focus_house": None, "label": "general reading",
              "candidates": candidates, "answer_goal": answer_goal,
              "answer_goal_candidates": goal_candidates}
    if not candidates:
        result.update(state="general", notice="I could not confidently map that wording to a supported topic; choose a topic or continue generally.")
    elif len(candidates) == 1:
        result.update(state="suggested", suggestion=candidates[0],
                      notice="Suggested from wording only; confirm or change the topic. The answer shape is a separate inference.")
    else:
        result.update(state="needs_confirmation", label="choose a focus",
                      notice="More than one supported topic may fit. Choose one, or continue generally; the chart will not be recast.")
    return result
