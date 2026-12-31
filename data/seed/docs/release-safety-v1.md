# Release Safety

ENG-415 / v1 / Effective 2025-12-01

## Production releases

The service owner keeps a rollback plan with the deployment record. Every release has a named operator and an independent reviewer.

### Change window

Deploy production changes Tuesday through Thursday from 09:00 to 15:00 UTC. No planned deployment starts on a company holiday.

An urgent fix outside the window requires the incident commander's approval and an active incident number.

### Canary rollout

Route 5 percent of traffic to the new release for at least 20 minutes. Compare the canary error rate with the previous stable release before expanding.

If the error rate doubles for 3 consecutive minutes, stop the rollout and restore the stable release.

### Change record

The operator attaches the build digest, test report and rollback command to the release ticket before deployment.

## Service recovery

During an incident, the incident commander coordinates all production changes.

### Rollback decision

The on-call engineer may begin a rollback without a second approval when customer transactions are failing. Notify the incident commander immediately.

### After-action review

Publish a blameless review within 5 business days of a customer-facing outage. Assign an owner and a due date to every corrective action.
