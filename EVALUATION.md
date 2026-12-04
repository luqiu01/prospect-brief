# Evaluation

How to measure whether the research is right, how long it takes, and what it costs, with a person checking the answers.

## Dataset format

```json
{
  "name": "my-benchmark-v1",
  "synthetic": false,
  "description": "20 accounts researched by hand in November 2026.",
  "tasks": [
    {
      "id": "t01",
      "company": "Example Venue Co",
      "website": "example.com",
      "reference": {
        "name": "Example Venue Co",
        "domain": "example.com",
        "industry": "Events services",
        "location": "San Jose, California",
        "employees": { "min": 30, "max": 60 },
        "funding": { "stage": null }
      },
      "manualMinutes": 22
    }
  ]
}
```

- `reference` holds values you verified yourself, with the sources you used kept elsewhere. Leave a field out if you don't know it.
- `manualMinutes` is how long manual research took. Measure it; don't estimate it.
- `synthetic: true` marks fictional data. A synthetic dataset may include `simulatedOutputs` keyed by task id (hand-written research results for exercising the screens).

Load a dataset on the Evaluation page ("Load dataset JSON"). `eval/datasets/synthetic-dev.json` ships with the app: six fictional companies on `.example` domains with hand-written outputs. It is labeled synthetic on the page, in CSV exports and in reports.

## Running

For each task, one of:
- **Research with AI** (real datasets, deployed server): calls the research endpoint, times it, and records usage.
- **Use my account's research**: reuse an account with the same domain that you already researched.
- **Load simulated output** (synthetic datasets only).

Then **Review**: the page compares the output with the reference for identity, industry, location, employees and funding, suggests a verdict, and you set the final one: correct, incorrect, unsupported (stated without a source), or unknown (not stated). Review time is measured from opening the review to saving it. Save writes one record per field plus a run record.

## Metrics

| Metric | Definition |
|---|---|
| Field accuracy | correct ÷ (correct + incorrect + unsupported), unknown excluded |
| Per-field accuracy | identity, industry, HQ location, size, funding |
| Unsupported answers | share of reviewed fields marked unsupported |
| Citation accuracy | evidence quotes found in their cited source ÷ all evidence quotes |
| Unsupported claim rate | fact claims not backed by a verified, provider or user source ÷ fact claims |
| Evidence coverage | the app's coverage score, averaged |
| ICP consistency | average fit spread across repeated runs of the same task (run a task more than once) |
| AI research time, review time | measured per run |
| Manual time | from the dataset or entered per task |
| Time saved per account | manual − (AI research + review), only when both sides exist |
| Cost per account | from usage × your pricing table; "unpriced" otherwise |
| Run success rate | runs without a failure ÷ runs; failures grouped by category |
| HubSpot / webhook outcomes | sync runs by status, deliveries delivered/failed, inbound count (when configured) |

Sample size is shown everywhere; under 30 tasks the report calls the numbers directional.

## Reports

- Page: Export CSV (all records) and Download report (Markdown).
- CLI, reproducible: `npm run eval:report -- --dataset path.json --records exported.json [--out file.md]`. Without `--records`, a synthetic dataset is scored from its simulated outputs with automatic verdicts, and the report says so. Set `REPORT_DATE` for a fixed date in the header.

`eval/reports/synthetic-dev-v1.md` is such a report. **It describes hand-written synthetic outputs scored automatically. It says nothing about real-world accuracy and must not be quoted as performance.**

## Recording a real benchmark

1. Pick 30+ companies from your real pipeline. Research each by hand, timing yourself, and write the reference values.
2. Save them in the format above with `synthetic: false`.
3. Enter model prices on AI usage & ROI (with the source page) so cost per account is computed.
4. Run each task with AI, review every field, save.
5. Export the CSV and report. Keep the dataset and export together so the numbers can be reproduced.
