# Nexura user guide

Nexura helps automotive suppliers respond when a customer reports a defective part. It reads the complaint in Jira Service Management, finds the suspect lots, starts the customer's deadlines, creates the containment tasks and guides the 8D report.

## Before you start

- A Jira Cloud site with Jira Service Management.
- Site administrator rights to install Nexura and change its settings.
- Jira Assets is optional. Nexura works without it.

## Try it with the demo

1. Open **Apps > Nexura > Settings**.
2. Under **Quality demo**, choose a service space and click **Load the Kelbrook world**. This loads a fictional supplier with parts, lots, shipments and two fictional customers.
3. Click **Create the sample complaint**, then open it.
4. Expand **Nexura Quality** on the right of the complaint. The analysis appears within about a minute.
5. Click **Show the map of suspect parts** to see every suspect lot and where the parts are now.
6. Click **Skip ahead 2 h** or **Skip ahead 4 h** to see how the deadlines and the countdown change. These buttons appear only for demo customers.

To remove the demo, click **Remove demo register**.

## Use your own data

Nexura traces complaints against a register of your customers, parts, lots, shipments and stock.

1. Export each list from your ERP or Excel as a CSV file.
2. In **Apps > Nexura > Settings > Your register**, add the files. Nexura recognises each file by its column headings. Click **Show the columns** to see the headings it expects.
3. Check the result. Every row is checked, and nothing is saved until you click **Import**.
4. In **Settings**, enter the key of the service space where customer complaints arrive.

**Try the example files** shows how an import looks. **Remove my import** removes imported data.

## Work on a complaint

When a complaint arrives in a watched service space, Nexura reads it and posts an internal note. Customers do not see that note. The **Nexura Quality** panel shows:

- the part, lot, quantity and defect it found, with the barcodes read from a photo of the box label
- the suspect lots, why they are suspect, and where the parts are: in your warehouse, in transit or delivered
- the line-stop countdown: when the customer runs out of good parts, and which option can reach them in time
- the cost so far and the cost still at risk
- the customer's containment and 8D deadlines, their defect rate (PPM), and earlier complaints about the same defect
- the containment tasks

If the customer did not say how much good stock they have, Nexura adds the question to the reply. When the customer answers, the countdown updates.

If you change the request, or the analysis is missing, click **Re-analyse from the request**.

## Approve a reply or a task

Open a containment task to see the drafted message. Nothing is sent until a person approves it. When you approve a customer reply, it is posted on the complaint in your name, and Jira Service Management may email it to the customer.

### Let the agent draft it

1. In Rovo Studio, turn on the **Work items** surface for the **Nexura Quality Agent**.
2. In Nexura settings, choose an ordinary Jira space (not a service space) for containment tasks.
3. Set a containment task's **Assignee** to the Nexura Quality Agent. It drafts the step and waits for your approval.

Nexura's code rejects a draft that contains a figure that is not in the register.

## Stop complaints closing too early

Edit the workflow used by your complaints. On the transition that closes a complaint, add the validator **Nexura 8D closure gate**. Jira then refuses to close the complaint until containment is confirmed and the 8D report is complete, and it lists what is missing.

When a complaint with a complete 8D report is closed, the customer gets a closure letter as a reply on their request.

## What the customer sees

On their request in the customer portal, customers see **Containment progress**: the containment steps, their deadlines, and when good parts should reach their line. They never see costs or other customers.

## Ask Rovo, or another assistant

Open Rovo, choose the **Nexura Quality Agent** and ask, for example:

- If lot L2611 is bad, where are the parts now?
- Will Halden's line stop before good parts arrive?
- Which quality escapes have a clock due soon?

To use Nexura's tools from another assistant that supports MCP, a site administrator turns on **Expose tools to MCP-compatible apps** under the Rovo settings in Atlassian Administration.

## Troubleshooting

- **"No quality escape found":** check that the service space is listed in Nexura settings and that the request mentions a part, a lot or a defect. Then click **Re-analyse from the request**.
- **The countdown says the figures are missing:** the customer has not given their remaining stock and daily use. Send the drafted reply to ask them.
- **The demo's shipments have already arrived:** click **Refresh demo dates**, then create a new sample complaint.
- **Assets is not available:** this depends on your Jira Service Management plan. You can use Nexura without it.
