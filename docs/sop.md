# How to use the change request process

Short guides for each role. No technical knowledge needed.

The overall path of a change request:

**Submitted → Triage → In Review → Awaiting Approval → Approved → In Implementation → Verification → Closed**

It can also go to **Needs Info** (missing details, back to the requester) or **Rejected** (not approved, the requester can revise and resubmit).

---

## Requester: asking for a change

1. Open the **Submit a change request** form (link from your team lead).
2. Describe what should change and why, pick the **Part**, and set a **Priority**.
3. Submit. Your request appears on the **Change Requests** board as **Submitted**. You don't need to do anything else.
4. **If you get a "Needs Info" notification:** open the item, add the missing details in an update, then set **Status** back to **Submitted**.
5. **If it's rejected:** the approver's reason will be in the item's updates. Revise the request and set **Status** back to **Submitted** to send it again.
6. You can follow progress any time on the board or the **ECR overview** dashboard.

## Engineer: reviewing and implementing

**Impact review**
1. When an ECR is in **In Review**, estimate the total cost of the change and enter it in **Cost Impact (USD)**.
2. Set **Status** to **Awaiting Approval**.
3. Within a few seconds, **Approver** and **Approval Due** fill in by themselves. If they don't, check **Sync Status** (see "If something looks wrong" below).

**Implementation**
1. When an ECR is approved, three tasks appear on **Implementation Tasks**: *Update drawing*, *Update BOM*, *Notify supplier*. Each is linked to the ECR and depends on the one before it.
2. Assign yourself as **Owner**, adjust **Timeline** if needed, and update **Status** as you go. Use **Stuck** if you're blocked.
3. When the last task is **Done**, the ECR moves to **Verification** by itself.

## Approver: manager or director

1. You're assigned as **Approver** automatically. Managers get changes under $10,000; the director gets $10,000 and above.
2. You have **3 working days**. The date is in **Approval Due**. Use the **My approvals** view to see what's waiting.
3. Open the ECR, read the description and cost, then set **Status** to:
   - **Approved**: tasks are created and the work starts.
   - **Rejected**: write the reason in an update first, so the requester knows what to change.
4. Overdue approvals show on the dashboard and in the weekly report.

## QA: verification

1. ECRs in **Verification** are ready to check: the drawing, BOM and supplier changes are done.
2. If it's good, set **Status** to **Closed**. It moves to the **Closed** group.
3. If not, write what's wrong in an update and set the affected task back to **Working on it**. Set the ECR to **In Implementation** too.

---

## If something looks wrong

Look at the **Sync Status** column on the ECR:

| Sync Status says | What to do |
|---|---|
| `ok …` | Nothing; the last automatic step worked. |
| `action needed: Cost Impact is empty …` | Fill in Cost Impact, then set Status to Awaiting Approval again. |
| `error …` | Tell the system owner and include the ECR number. They'll use the runbook. |
| Nothing changed after a minute | Tell the system owner. |
