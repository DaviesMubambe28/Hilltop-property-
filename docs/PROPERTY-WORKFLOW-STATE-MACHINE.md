# Property Workflow State Machine

- Draft: agent/admin creates, agent may submit.
- Submitted: agent has submitted; editor may begin review or request changes.
- Under review: editor may request changes; admin may approve/reject/request changes.
- Changes requested: agent/admin may resubmit; admin may reject or move to under review.
- Approved: admin alone may publish or request changes.
- Published: admin alone may request changes and initiate the owner-approved revision/unpublication workflow.
- Rejected: no agent resubmission in the local transition model; admin/owner reconciliation is required.

Publication remains separate from listing verification. Material edits to approved/published/rejected listings require an explicit revision path.
