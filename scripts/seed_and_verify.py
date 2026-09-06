#!/usr/bin/env python3
"""Seed the Xplore demo data and verify every guarantee end to end."""

import json
import random
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "http://localhost:18080"
PASSWORD = "Password123!"
random.seed(7)

PASS, FAIL = [], []


def call(method, path, token=None, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as res:
            raw = res.read().decode()
            return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            return err.code, json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            return err.code, {"raw": raw}


def login(email):
    status, body = call("POST", "/api/v1/auth/login", body={"email": email, "password": PASSWORD})
    if status != 200:
        sys.exit(f"login failed for {email}: {status} {body}")
    return body["accessToken"], body["user"]


def check(name, condition, detail=""):
    (PASS if condition else FAIL).append(name)
    print(f"  {'PASS' if condition else 'FAIL'}  {name}" + (f"  — {detail}" if detail else ""))


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------------------------------
# Actors
# --------------------------------------------------------------------------

print("\n=== 1. Sign in ===")
hr_token, hr_user = login("hr@xplore.com")
interviewers = {}
for email in ("alice@xplore.com", "bob@xplore.com", "carol@xplore.com"):
    token, user = login(email)
    interviewers[email] = {"token": token, "user": user}
    print(f"  {user['fullName']:<14} {user['yearsExperience']}y  {', '.join(user['skills'])}")

EXTRA_INTERVIEWERS = [
    ("dave@xplore.com", "Dave Kumar", ["system design", "architecture", "microservices", "java"], 14),
    ("erin@xplore.com", "Erin Walsh", ["kubernetes", "devops", "terraform", "aws"], 11),
    ("frank@xplore.com", "Frank Osei", ["data", "sql", "spark", "airflow"], 9),
]
for email, name, skills, years in EXTRA_INTERVIEWERS:
    status, _ = call("POST", "/api/v1/auth/register", body={
        "email": email, "password": PASSWORD, "fullName": name,
        "role": "INTERVIEWER", "skills": skills,
        "yearsExperience": years, "department": "Engineering",
    })
    token, user = login(email)
    interviewers[email] = {"token": token, "user": user}
    print(f"  {user['fullName']:<14} {user['yearsExperience']}y  {', '.join(user['skills'])}")

# --------------------------------------------------------------------------
# Slots
# --------------------------------------------------------------------------

print("\n=== 2. Interviewers publish availability ===")
base_day = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(days=1)
slot_total = 0
for index, (email, data) in enumerate(interviewers.items()):
    batch = []
    # Two weeks of availability so "next week" prompts have something to find.
    for day in range(12):
        for hour in (9, 11, 14, 16):
            start = base_day + timedelta(days=day, hours=hour - base_day.hour + index)
            batch.append({"startTime": iso(start), "endTime": iso(start + timedelta(hours=1))})
    status, body = call("POST", "/api/v1/slots/bulk", data["token"], {"slots": batch})
    created = len(body) if isinstance(body, list) else 0
    slot_total += created
    print(f"  {data['user']['fullName']:<14} published {created} slots")
check("bulk slot publishing works", slot_total >= 200, f"{slot_total} slots")

# --------------------------------------------------------------------------
# Candidates
# --------------------------------------------------------------------------

print("\n=== 3. Candidates (with resumes) ===")
CANDIDATES = [
    ("Priya Sharma", ["java", "kafka", "spring"], 8, "Senior Backend Engineer",
     "Priya Sharma\npriya.sharma@example.com\nSenior Backend Engineer with 8 years experience "
     "building Java and Spring Boot services on Kafka. Led migration of a monolith to "
     "event-driven microservices handling 40k events per second."),
    ("Rahul Verma", ["java", "system design", "microservices"], 11, "Staff Engineer",
     "Rahul Verma\nrahul.verma@example.com\nStaff Engineer, 11 years. Deep system design and "
     "microservices background across java and kubernetes platforms."),
    ("Ananya Iyer", ["react", "typescript", "css"], 5, "Frontend Engineer",
     "Ananya Iyer\nananya.iyer@example.com\nFrontend engineer with 5 years of react and "
     "typescript, focused on design systems and accessibility."),
    ("Daniel Cruz", ["python", "ml", "pytorch"], 6, "ML Engineer",
     "Daniel Cruz\ndaniel.cruz@example.com\n6 years in python and ml, shipping pytorch models "
     "to production recommendation systems."),
    ("Mei Tanaka", ["data", "sql", "spark"], 7, "Data Engineer",
     "Mei Tanaka\nmei.tanaka@example.com\nData engineer, 7 years across spark, airflow and sql "
     "warehouses processing petabyte-scale pipelines."),
    ("Omar Haddad", ["kubernetes", "devops", "aws"], 9, "Platform Engineer",
     "Omar Haddad\nomar.haddad@example.com\nPlatform engineer with 9 years running kubernetes "
     "and terraform on aws for regulated workloads."),
    ("Sofia Rossi", ["react", "nodejs", "typescript"], 4, "Full-stack Engineer",
     "Sofia Rossi\nsofia.rossi@example.com\n4 years full-stack across react and nodejs."),
    ("Ken Adeyemi", ["java", "kafka", "postgres"], 3, "Backend Engineer",
     "Ken Adeyemi\nken.adeyemi@example.com\n3 years of java, kafka and postgres work on "
     "payments infrastructure."),
]

candidates = []
for name, skills, years, role, resume in CANDIDATES:
    email = name.lower().replace(" ", ".") + "@example.com"
    status, body = call("POST", "/api/v1/candidates", hr_token, {
        "fullName": name, "email": email, "skills": skills,
        "yearsExperience": years, "targetRole": role, "resumeText": resume,
        "phone": "+1-555-%04d" % random.randint(1000, 9999),
    })
    if status == 201:
        candidates.append(body)
        print(f"  {name:<14} {years}y  {role}")
check("candidates created", len(candidates) == len(CANDIDATES), f"{len(candidates)}")

# --------------------------------------------------------------------------
# Matching + booking across rounds
# --------------------------------------------------------------------------

print("\n=== 4. HR matches and books across rounds ===")
ROUNDS = ["SCREENING", "TECHNICAL", "SYSTEM_DESIGN", "HIRING_MANAGER"]
window_from = iso(datetime.now(timezone.utc))
window_to = iso(datetime.now(timezone.utc) + timedelta(days=10))

booked = []
for candidate in candidates:
    status, matches = call("POST", "/api/v1/slots/match", hr_token, {
        "candidateId": candidate["id"], "from": window_from, "to": window_to,
        "minSkillOverlap": 1, "requireExperienceMatch": True,
    })
    if status != 200 or not matches:
        print(f"  {candidate['fullName']:<14} no matches")
        continue
    rounds_for_candidate = ROUNDS[: random.randint(1, 3)]
    for round_name, match in zip(rounds_for_candidate, matches):
        status, body = call("POST", "/api/v1/interviews", hr_token, {
            "candidateId": candidate["id"], "slotId": match["slot"]["id"],
            "round": round_name, "notes": f"Seeded {round_name.lower()} round",
        })
        if status == 201:
            booked.append(body)
            print(f"  {candidate['fullName']:<14} {round_name:<15} "
                  f"{body['interviewerName']:<14} {body['startTime']}")
check("interviews booked", len(booked) >= 8, f"{len(booked)} interviews")

# --------------------------------------------------------------------------
# The core invariant
# --------------------------------------------------------------------------

print("\n=== 5. Verify: one interview cannot book two slots ===")
# BusinessRuleException maps to 409 Conflict — the correct status for a
# request that is well-formed but violates an invariant.
status, avail = call("GET", "/api/v1/slots/available", hr_token)
probe = candidates[0]

status, body = call("POST", "/api/v1/interviews", hr_token, {
    "candidateId": probe["id"], "slotId": avail[0]["id"],
    "additionalSlotIds": [avail[1]["id"]],
})
check("multi-slot request rejected", status == 409, f"HTTP {status} — {body.get('detail', '')}")

taken = booked[0]
status, body = call("POST", "/api/v1/interviews", hr_token, {
    "candidateId": probe["id"], "slotId": taken["slotId"],
})
check("already-booked slot rejected", status == 409, f"HTTP {status} — {body.get('detail', '')}")

# A fresh candidate keeps the idempotency probe free of overlap conflicts.
status, idem_candidate = call("POST", "/api/v1/candidates", hr_token, {
    "fullName": "Idempotency Probe", "email": "idem.probe@example.com",
    "skills": ["java", "kafka"], "yearsExperience": 2,
})
status, idem_matches = call("POST", "/api/v1/slots/match", hr_token, {
    "candidateId": idem_candidate["id"], "from": window_from, "to": window_to,
    "minSkillOverlap": 1, "requireExperienceMatch": True,
})
key = "seed-idempotency-probe"
status_a, first = call("POST", "/api/v1/interviews", hr_token, {
    "candidateId": idem_candidate["id"], "slotId": idem_matches[0]["slot"]["id"],
    "round": "TECHNICAL", "idempotencyKey": key,
})
status_b, replay = call("POST", "/api/v1/interviews", hr_token, {
    "candidateId": idem_candidate["id"], "slotId": idem_matches[1]["slot"]["id"],
    "round": "TECHNICAL", "idempotencyKey": key,
})
check("idempotent retry returns the original booking",
      status_a == 201 and status_b == 200 and first.get("id") == replay.get("id"),
      f"HTTP {status_a} then {status_b}, same interview id="
      f"{first.get('id') == replay.get('id')}")

status, body = call("POST", "/api/v1/interviews", hr_token, {
    "candidateId": candidates[2]["id"], "slotId": idem_matches[2]["slot"]["id"],
})
check("skill-mismatch booking rejected", status == 409,
      f"HTTP {status} — {body.get('detail', '')}")

# --------------------------------------------------------------------------
# Scorecards
# --------------------------------------------------------------------------

print("\n=== 6. Interviewers file scorecards ===")
filed = 0
for interview in booked[:10]:
    owner = next((d for d in interviewers.values()
                  if d["user"]["id"] == interview["interviewerId"]), None)
    if not owner:
        continue
    skills = owner["user"]["skills"][:3]
    status, body = call("POST", "/api/v1/feedback", owner["token"], {
        "interviewId": interview["id"],
        "overallRating": random.choice([3, 4, 4, 5]),
        "recommendation": random.choice(["HIRE", "HIRE", "STRONG_HIRE", "NO_HIRE"]),
        "skillRatings": {skill: random.randint(3, 5) for skill in skills},
        "strengths": "Clear reasoning and solid hands-on depth.",
        "concerns": "Wants more exposure to large-scale operations.",
    })
    if status == 201:
        filed += 1
        print(f"  {body['candidateName']:<14} {body['round']:<15} "
              f"{body['overallRating']}/5  {body['recommendation']}")
check("scorecards submitted", filed >= 5, f"{filed} scorecards")

if booked:
    owner = next((d for d in interviewers.values()
                  if d["user"]["id"] == booked[0]["interviewerId"]), None)
    status, body = call("POST", "/api/v1/feedback", owner["token"], {
        "interviewId": booked[0]["id"], "overallRating": 5, "recommendation": "HIRE",
    })
    check("duplicate scorecard rejected", status == 409,
          f"HTTP {status} — {body.get('detail', '')}")

    # Only the assigned interviewer may file the scorecard.
    other = next(d for d in interviewers.values()
                 if d["user"]["id"] != booked[1]["interviewerId"]
                 and d["user"]["role"] == "INTERVIEWER")
    status, body = call("POST", "/api/v1/feedback", other["token"], {
        "interviewId": booked[1]["id"], "overallRating": 5, "recommendation": "HIRE",
    })
    check("scorecard from the wrong interviewer rejected", status == 409,
          f"HTTP {status} — {body.get('detail', '')}")

# --------------------------------------------------------------------------
# Waitlist auto-rebooking
# --------------------------------------------------------------------------

print("\n=== 7. Waitlist auto-rebooking on cancellation ===")
import time

status, waitlisted = call("POST", "/api/v1/candidates", hr_token, {
    "fullName": "Waitlist Probe", "email": "waitlist.probe@example.com",
    "skills": ["java", "kafka"], "yearsExperience": 2,
    "targetRole": "Backend Engineer",
})
status, entry = call("POST", "/api/v1/waitlist", hr_token, {
    "candidateId": waitlisted["id"], "desiredRound": "TECHNICAL",
    "windowStart": iso(datetime.now(timezone.utc)),
    "windowEnd": iso(datetime.now(timezone.utc) + timedelta(days=10)),
    "priority": 90,
})
check("waitlist entry created", status == 201, waitlisted["fullName"])

# Only a SCHEDULED interview releases its slot — a completed round keeps it.
status, current = call("GET", "/api/v1/interviews", hr_token)
skills_by_interviewer = {d["user"]["id"]: set(d["user"]["skills"]) for d in interviewers.values()}
target = next((i for i in current
               if i["status"] == "SCHEDULED"
               and i["candidateId"] != waitlisted["id"]
               and skills_by_interviewer.get(i["interviewerId"], set())
               & set(waitlisted["skills"])), None)

if not target:
    check("released slot auto-booked from waitlist", False, "no suitable SCHEDULED interview")
else:
    status, _ = call("PATCH", f"/api/v1/interviews/{target['id']}/status", hr_token,
                     {"status": "CANCELLED", "notes": "Seed: testing waitlist rebooking"})
    print(f"  cancelled {target['candidateName']} / {target['interviewerName']} "
          f"at {target['startTime']}")
    time.sleep(3)
    status, refreshed = call("GET", "/api/v1/waitlist", hr_token)
    still_waiting = any(e["candidateId"] == waitlisted["id"] for e in refreshed)
    status, their_interviews = call(
        "GET", f"/api/v1/interviews/candidate/{waitlisted['id']}", hr_token)
    auto = [i for i in their_interviews if "waitlist" in (i.get("notes") or "").lower()]
    check("released slot auto-booked from waitlist", bool(auto) and not still_waiting,
          f"{len(auto)} auto-booked, still waiting={still_waiting}")
    for i in auto:
        print(f"    auto-booked: {i['candidateName']} / {i['interviewerName']} "
              f"at {i['startTime']}")

# --------------------------------------------------------------------------
# Reschedule
# --------------------------------------------------------------------------

print("\n=== 8. Reschedule keeps one-slot-per-interview ===")
status, scheduled = call("GET", "/api/v1/interviews", hr_token)
movable = next((i for i in scheduled if i["status"] == "SCHEDULED"), None)
status, avail = call("GET", "/api/v1/slots/available", hr_token)
if movable and avail:
    status, body = call("POST", f"/api/v1/interviews/{movable['id']}/reschedule", hr_token,
                        {"newSlotId": avail[0]["id"], "reason": "Candidate requested a later slot"})
    check("reschedule succeeded", status == 200,
          f"{movable['startTime']} -> {body.get('startTime')}" if status == 200
          else body.get("detail", ""))
    if status == 200:
        status, retry = call("POST", f"/api/v1/interviews/{movable['id']}/reschedule", hr_token,
                             {"newSlotId": body["slotId"]})
        check("rescheduling onto the same slot rejected", status == 409,
              f"HTTP {status} — {retry.get('detail', '')}")

# --------------------------------------------------------------------------
# Calendar invite
# --------------------------------------------------------------------------

print("\n=== 9. Calendar invite ===")
req = urllib.request.Request(
    f"{BASE}/api/v1/interviews/{booked[0]['id']}/calendar.ics",
    headers={"Authorization": "Bearer " + hr_token})
try:
    with urllib.request.urlopen(req) as res:
        ics = res.read().decode()
    check("ICS invite generated",
          "BEGIN:VCALENDAR" in ics and "BEGIN:VEVENT" in ics and "VALARM" in ics,
          f"{len(ics)} bytes")
except urllib.error.HTTPError as err:
    check("ICS invite generated", False, str(err))

# --------------------------------------------------------------------------
# AI
# --------------------------------------------------------------------------

print("\n=== 10. AI capabilities ===")
status, ai = call("GET", "/api/v1/ai/status", hr_token)
print(f"  provider: {ai.get('activeProvider')} — {ai.get('note')}")

status, parsed = call("POST", "/api/v1/ai/parse-resume", hr_token, {
    "resumeText": "Jordan Blake\njordan.blake@example.com\nPrincipal engineer with 13 years "
                  "experience across java, kafka, kubernetes and system design. Built "
                  "multi-region event pipelines.",
})
check("resume parsing extracts skills + experience",
      status == 200 and len(parsed.get("skills", [])) >= 3 and parsed.get("yearsExperience") == 13,
      f"{parsed.get('yearsExperience')}y, {parsed.get('seniority')}, {parsed.get('skills')}")

status, avail = call("GET", "/api/v1/slots/available", hr_token)
status, explanation = call("POST", "/api/v1/ai/explain-match", hr_token, {
    "candidateId": candidates[0]["id"], "slotId": avail[0]["id"],
})
check("match explanation returns a verdict + confidence",
      status == 200 and "verdict" in explanation,
      f"{explanation.get('verdict')} @ {explanation.get('confidence')}")
print(f"    {explanation.get('rationale', '')[:150]}")

status, questions = call("POST", "/api/v1/ai/questions", hr_token, {
    "candidateId": candidates[0]["id"], "round": "TECHNICAL", "count": 5,
})
check("question generation", status == 200 and len(questions.get("questions", [])) >= 3,
      f"{len(questions.get('questions', []))} questions")
for q in questions.get("questions", [])[:2]:
    print(f"    [{q['skill']}/{q['difficulty']}] {q['question'][:90]}")

status, summary = call("POST", "/api/v1/ai/summarize-candidate", hr_token,
                       {"candidateId": candidates[0]["id"]})
check("feedback summarization", status == 200 and "consensusRecommendation" in summary,
      f"{summary.get('consensusRecommendation')} over {summary.get('roundsCompleted')} round(s)")
print(f"    {summary.get('narrative', '')[:160]}")

status, copilot = call("POST", "/api/v1/ai/copilot", hr_token,
                       {"prompt": "Book Priya with a kafka expert next week", "autoBook": False})
check("scheduling copilot resolves candidate + skills",
      status == 200 and copilot.get("candidateName") == "Priya Sharma",
      f"{copilot.get('candidateName')} / skills={copilot.get('requiredSkills')} / "
      f"{len(copilot.get('proposedSlots', []))} slots")
print(f"    {copilot.get('message', '')}")

# --------------------------------------------------------------------------
# Outbox, audit, analytics
# --------------------------------------------------------------------------

print("\n=== 11. Event pipeline + analytics ===")
status, events = call("GET", "/api/v1/analytics/events?limit=200", hr_token)
sent = [e for e in events if e["status"] == "SENT"]
kinds = sorted({e["eventType"] for e in events})
check("outbox events published", status == 200 and len(sent) > 0,
      f"{len(sent)}/{len(events)} SENT")
print(f"    event types: {', '.join(kinds)}")

status, audit = call("GET", "/api/v1/analytics/audit?limit=200", hr_token)
check("audit trail populated", status == 200 and len(audit) > 0, f"{len(audit)} entries")

status, dash = call("GET", "/api/v1/analytics/dashboard", hr_token)
check("analytics dashboard", status == 200 and "slotUtilizationPct" in dash)
if status == 200:
    print(f"    candidates={dash['totalCandidates']} interviewers={dash['totalInterviewers']} "
          f"scheduled={dash['interviewsScheduled']} completed={dash['interviewsCompleted']}")
    print(f"    slots {dash['slotsBooked']}/{dash['slotsTotal']} booked "
          f"({dash['slotUtilizationPct']}% utilization), {dash['slotsAvailable']} open")
    print(f"    funnel: " + "  ".join(
        f"{k[:4]}={v}" for k, v in dash["candidatesByStage"].items() if v))
    print(f"    outbox: {dash['outbox']}")
    uncovered = [g["skill"] for g in dash["skillGaps"] if g["status"] == "UNCOVERED"]
    if uncovered:
        print(f"    uncovered skills: {', '.join(uncovered[:8])}")

# --------------------------------------------------------------------------
# Authorization
# --------------------------------------------------------------------------

print("\n=== 12. Authorization boundaries ===")
alice = interviewers["alice@xplore.com"]["token"]
status, _ = call("GET", "/api/v1/analytics/dashboard", alice)
check("interviewer blocked from HR analytics", status == 403, f"HTTP {status}")
status, _ = call("POST", "/api/v1/candidates", alice, {
    "fullName": "Nope", "email": "nope@example.com", "skills": ["java"], "yearsExperience": 1})
check("interviewer blocked from creating candidates", status == 403, f"HTTP {status}")
status, _ = call("GET", "/api/v1/interviews", None)
check("anonymous request rejected", status in (401, 403), f"HTTP {status}")

# --------------------------------------------------------------------------

print("\n" + "=" * 60)
print(f"  {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for name in FAIL:
        print(f"    FAILED: {name}")
print("=" * 60)
sys.exit(1 if FAIL else 0)
