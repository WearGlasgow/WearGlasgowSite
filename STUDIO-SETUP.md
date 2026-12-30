# Wear Glasgow studio diary

The site uses the existing `wearglasgow` Firebase project, the `website-contact` Functions codebase in `us-central1`, and GitHub Pages. The public calendar is off until a studio admin publishes it. Google Calendar is optional.

## Enable Firebase for the studio

1. The public Firebase web SDK key for WearGlasgow Web is in `admin/config.js`. Keep private keys, OAuth secrets and passwords out of the website. Firebase Authentication needs the Identity Toolkit and Token Service APIs.
2. Google sign-in is enabled for `wearglasgow`, with `wearglasgow.co.uk` authorised. Keep email/password available for the separate booking app. The studio backend requires a verified Google sign-in, a matching Firebase UID, and an active `websiteStudioAdmins/UID` document with a lowercase `email` matching the token. The two studio accounts have been provisioned. Set `active` to false to revoke access. Both people must use a Google account with the exact authorised email. A Gmail alias or alternate address will not match.
3. Verify the deployed Firestore rules deny all client access to `websiteStudioAdmins`, `websiteStudioPrivate`, `websiteStudio` and `websiteEnquiries`. The checked-in rules deny these by default. The Functions runtime service account needs Firestore read/write access and Firebase Auth user lookup for revoked-token checks. Keep the separate room booking app's rules and admin records unchanged.
4. With Node 22 and Firebase CLI signed into the project, run these commands at the repository root. The existing email notification function needs redeployment to include preferred dates. Keep its existing Gmail secrets.

```sh
npm ci --prefix functions
node --test functions/*.test.js scripts/*.test.cjs
firebase deploy --project wearglasgow --only functions:website-contact:studioAdmin,functions:website-contact:studioJobs,functions:website-contact:studioAvailability,functions:website-contact:submitEnquiry,functions:website-contact:emailEnquiry
```

5. Publish the static site through its existing GitHub Pages workflow. Sign in at `https://wearglasgow.co.uk/admin/`. Save working days, hours and notice. Use **Preview** under **Availability** to test the customer calendar without sending an enquiry or publishing. **Customer calendar** saves immediately when switched on or off. Leave it off during private tests. A hidden calendar returns no public dates and rejects new dated requests, while general enquiries remain available. Verify in a signed-out browser that only date statuses appear. Test sign-in for each approved user and confirm a third account receives no diary or inbox data. Test one enquiry with a date and one without. Both use the same CONTACT_MAILBOX secret and Gmail sender. Dated enquiries have a calendar request subject with the date and use the existing notification trigger. No Google Calendar connection is needed for these emails. The contact form still works when the calendar is unpublished.

## Stock and QR labels

Deploy with `firebase deploy --project wearglasgow --only functions:website-contact:studioStock` before publishing the admin pages. Stock uses the same verified studio sign-in as Jobs and an admin-only Firestore collection `websiteStock`. No browser database rules, room booking changes or additional secrets are needed. The first saved item creates the collection.

- Open **Menu → Stock → Add item**. Use a separate item for each colour, size or storage location that needs its own count. Metres allow two decimal places. Other units are whole numbers. Quantities are stored in hundredths and costs in pence. An item’s unit and code are fixed.
- Open an item and choose **QR label**, or filter the stock list and choose **QR labels** for a sheet. Each QR code links to the signed-in item view using only its permanent code. Print with the white border intact. Renaming the item keeps the same code. Scan a studio label with **Scan QR**, choose a photo, or enter the code. The phone camera can also open the link directly. Supplier product barcodes are outside this format.
- **Start stocktake** counts the filtered list. Scan to jump to a row. Enter the physical quantity, including zero for empty stock. Blank rows stay unchanged. Review and confirm up to 200 counts together. Refresh and recheck if someone else updated one of those items. Unsaved counts are held only while the dialog is open.
- Use **Receive** or **Use stock** for changes between counts. The 30 most recent changes appear in each item. Empty items can be archived and restored. **Reorder** shows items at or below their threshold. CSV export includes the filtered list. Stock values exclude unpriced items and do not create bookkeeping entries.

The local QR libraries are qrcode-generator 2.0.4 (MIT) and jsQR 1.4.0 (Apache 2.0), bundled as minified ES modules via esbuild 0.25.12. Their licences are in `admin/vendor`. The scanner only processes images on the device and stops the camera when it closes or the page is hidden.

## Jobs and manual enquiries

- Deploy the updated emailEnquiry trigger, studioJobs and studioAdmin before publishing the admin frontend. All use the existing website-contact codebase. Manual entries have deliveryStatus `internal` and the trigger skips them.
- Choose **Menu → Jobs** or **Enquiries → New enquiry**. Enter a client name or username and description. Set the source for phone calls, walk-ins, WhatsApp, Instagram, email, referrals or other channels. The default is Phone. No contact details are required. Website enquiries and manual jobs use the same private websiteEnquiries documents. No migration is needed.
- Choose a stage on the card or drag it on desktop. Refresh for changes made by another admin. Use **Actions → Reserve date** to block a day. Moving a card to Booked alone leaves availability unchanged. Cancel a reservation through Enquiries. Completion retains existing reservations. Declined and cancelled records stay in Enquiries.
- A job can include a checklist, fitting date, deadline, price, deposit, notes and up to ten photos. The studioJobs runtime needs object access under jobs/ in the existing private bills bucket. The admin API returns photos on request. Quote PDFs use the saved client name, title and price. Ready opens a draft when you choose the contact action.
- Under **Materials**, search stock or scan a label. **Add & deduct stock** takes the quantity from the available balance immediately. Enter a selling price per unit to charge extra or leave it blank for items included in the quote. Purchase costs stay private. Changing prices and moving cards leave stock unchanged.
- Choose **Return** on the job for unused quantities. Use Enquiries to find cancelled or declined jobs. Cancellation leaves stock unchanged because materials may already be cut or used. Restore archived items in Stock before returning them. Each deduction or return updates the job, stock and movement history together.
- Move a job to **To invoice** to create one numbered draft for the base price less deposit plus priced materials. Re-entering the stage reuses the linked invoice. Job changes update the generated draft until the first review and save. Check client details, price and deposit before saving. Once saved, edit the invoice separately. Completed jobs can still open an invoice directly. Nothing sends automatically. Record deposits separately in Finance.

For an existing studio with Stock enabled, deploy the job and invoice changes before publishing the admin files.

```sh
firebase deploy --project wearglasgow --only functions:website-contact:studioJobs,functions:website-contact:studioInvoices,functions:website-contact:studioAdmin
```

## Provision studio access with the Admin SDK

The operator script is only needed to provision missing records. Verify the rules in step 3 first. It requires the Functions dependencies and Google Application Default Credentials with permission to look up Firebase Auth users and write Firestore documents in `wearglasgow`. Keep credentials outside the repository. A Firebase CLI login alone does not configure Application Default Credentials.

Use existing, verified Firebase Authentication email addresses in place of the examples. Run the read-only check first.

```sh
node scripts/setup-studio.cjs studio@example.com developer@example.com
node scripts/setup-studio.cjs --apply studio@example.com developer@example.com
```

The script checks both accounts before writing, creates only missing records in one transaction and verifies them afterwards. A new diary starts unpublished with Google Calendar disconnected. Existing settings, booking records and disabled access stay untouched. The script stops if any requested account is missing, disabled or unverified.

Project permissions are managed separately in Google Cloud IAM. The designated developer already has the Owner role on the shared project. The studio inbox still requires its own UID record.

## Optional Google Calendar setup

A project owner does this once. Studio staff can then connect, refresh or disconnect their own primary calendar from the dashboard without developer access.

1. Enable Google Calendar API and configure the OAuth audience for the studio. Use a dedicated Web application OAuth client, separate from the Gmail desktop client. Request only `https://www.googleapis.com/auth/calendar.freebusy`. If an external app is in testing, add the studio account as a test user. Testing grants can expire after seven days. Complete any required verification for long-term access.
2. Add `https://wearglasgow.co.uk` and `https://www.wearglasgow.co.uk` as authorised JavaScript origins. The Google Identity Services code popup uses the calling origin as its redirect URI. Register matching origins as redirect URIs as needed. Put the public web client ID in `admin/config.js` as `googleClientId`.
3. Set `googleCalendar` in `functions/integrations.json` to true for the integration deployment and keep it enabled in future releases while the integration is active. This registers the two optional functions, which require the OAuth secret even for Firebase CLI discovery. At the interactive secret prompt enter a single JSON object with keys `clientId` and `clientSecret` containing the web client values. Keep this secret out of the repo. Cloud Scheduler runs every 15 minutes and may incur charges.

```sh
firebase functions:secrets:set STUDIO_CALENDAR_OAUTH --project wearglasgow
firebase deploy --project wearglasgow --only functions:website-contact:studioCalendar,functions:website-contact:refreshStudioCalendar
```

4. Publish the updated static configuration. In **Studio diary**, select **Connect Google Calendar**, choose the intended studio Google account and allow availability access. Use **Sync now** to verify a test busy period and check the public form. **Disconnect** deletes Firebase's stored refresh token and busy summaries. To revoke the Google grant itself, use [Google Account connections](https://myaccount.google.com/connections). Check for other services sharing the Google project before revoking. If Google does not return a refresh token on reconnect, review the previous grant there.

## Studio workflow

- The diary shows the next 180 days in Glasgow time. Defaults are Monday to Friday, 09:00–17:00, with one calendar day's notice. Date overrides apply to an inclusive range. Choose **Usual hours** to remove an override.
- Google supplies busy intervals for the primary calendar only. The server retains only date summaries and a server-only refresh token. A partially busy day becomes limited. A full working day becomes unavailable. Failed syncs or results older than an hour keep closed dates blocked and mark other open dates limited. The diary never creates Google events.
- Customers can request available or limited dates, or enquire without a date. Approving reserves the day for one project. Cancelling releases the reservation subject to normal limits. Completing retains the reservation. Reply opens the email app. Decisions do not automatically email the customer.
- The public endpoint returns only dates and statuses. A transaction checks availability during submission and again at approval. The studio email notification and contact rate limits still apply.

## Invoices

Deploy the private endpoint from the same tested revision as the admin site with
`firebase deploy --project wearglasgow --only functions:website-contact:studioInvoices`.
No billing data needs seeding. Existing rules must deny direct Firestore access to
`websiteInvoices`, `websiteInvoiceTemplates` and `websiteStudioPrivate`. Both studio
admins share the invoice history and number sequence. Each admin has a personal
email template. Autofill uses saved invoices only. The dashboard reads enquiry
names, dates and decisions for counts, activity and upcoming bookings.

- New drafts receive the next WG number on first save. Enter the correct business
  identity, contact details, payment terms and client details before issuing.
  Amounts use GBP. Unit prices exclude VAT. Include VAT is off for new invoices.
  Switching it on requires a VAT registration number and applies one editable rate.
- History is newest number first. The list, filters, totals and autofill use the
  loaded invoices. Load older invoices in groups of 50 when needed. New invoices
  reuse studio details. Duplicate copies a saved invoice with new dates and number.
- Download PDF and Send invoice save edits and generate a new PDF in memory.
  Firestore holds invoice data, payment records and templates. Exports downloaded to your
  device or added to messages are subject to your device and mail storage settings.
- Use Email template to insert fields like `{{client}}`, `{{number}}`, `{{total}}`,
  `{{paid}}`, `{{balance}}` and `{{due}}`.
  **Copy address & share PDF** copies the client’s email address before opening
  the share sheet. Choose a mail app and paste the address into **To**. Check the
  message and PDF because some apps only accept the file.
  **Open pre-filled email** fills the recipient, subject and message. Download
  and attach the PDF manually. A compatible mail app can also open the .eml
  draft with both the recipient and attachment. Review before sending.
  Choose **Mark as sent** in the editor or the draft’s three-dot menu in
  Invoice history. Confirming locks the invoice against edits without sending mail.

## Dashboard and payments

- **Home** shows the last six months of payments by date received in Glasgow.
  Select a month to see its total. Outstanding includes all sent invoices with a
  balance. Overdue is the portion still due after the due date. Drafts are excluded.
  Use Refresh to pick up another admin’s changes immediately.
- The dashboard shows up to five unpaid balances in due-date order and five
  approved bookings from today onwards. Enquiry counts cover the current month.
  Recent activity combines this month’s enquiries with invoice and payment events.
- Select a balance or choose **Invoices → ••• → Record payment**. Enter the
  amount received, date and method. A deposit or part payment leaves the rest
  outstanding. This is a manual record. No money moves and no email is sent.
- Use **Void** in the payment history to correct an entry, then add the correct
  amount. The original record and correction stay on the invoice in Firestore.
  A void removes the entry from totals and does not issue a refund.
- Download a fresh PDF or prepare a new email to show an updated balance.
  Existing email templates keep their wording. Use `{{balance}}` for the amount
  still due and `{{total}}` for the original invoice total.

## Install Wear Studio

Open https://wearglasgow.co.uk/admin/ in a regular browser window. In **Settings**, choose **Install app** when offered. On Android, Chrome also offers **Add to Home screen → Install** in its menu. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**. Launch the installed app and sign in with an approved account if prompted.

The manifest and service worker are scoped to `/admin/`. The app needs internet access. The worker provides a static retry screen for failed page loads and does not store customer records, invoices, tokens or PDFs. No Firebase deployment is required to update the app shell.

## Finance for a non-VAT-registered sole trader

The private studioInvoices function reads invoice payments and stores confirmed
cashbook entries under websiteStudioPrivate/cashbook/entries. Both verified
studio admins share the business ledger. No new client Firestore access or
database seed is needed. Finance uses the GBP amount actually received or
paid, with no VAT split. The existing optional VAT setting in the invoice
editor remains available. A draft or an unpaid invoice does not create income.

- Enter expenses, non-invoiced income, refunds, contributions, drawings and
  transfers under **Finance → Add entry**. Use **Record payment** on the invoice
  for a manual invoice receipt. Record only the business portion of a mixed
  cost. Owner funding, drawings and transfers stay outside profit.
- A paid invoice appears automatically. Use the invoice's payment history to
  void a mistaken payment. For another entry, choose **Void**, then record the
  replacement. A void preserves the original and removes it from totals.
- Use **Finance → Import statement** for a monthly Nationwide current account
  PDF from My Documents. Use an unlocked, text-based file with Date,
  Description, separate In and Out columns and Balance. Scans and photos are
  unsupported. Check dates, directions, totals and any missing lines against
  the original. If prompted, select the end month printed on the statement
  and choose the file again. Limit 10 MB, 60 pages and 5,000 transactions.
  Do not use the supplier upload for a bank statement.
- Alternatively, choose a transaction CSV or save a spreadsheet as CSV. Use Date,
  Description and either a signed Amount or separate Paid in and Paid out.
  Use DD/MM/YYYY or YYYY-MM-DD dates. Supports up to 5,000 rows and 2 MB.
- Both payment directions are shown by default for the dedicated studio
  account. Tick **Incoming payments only** for a partial review. Full
  reconciliation needs both directions.
- The browser parses the file in memory. Leaving Finance clears the preview.
  Only a confirmed row sends business data and a duplicate detection key.
  Check the description before saving. Imported invoice matches use the
  invoice details instead of storing the bank description.
- Check suggestions against the invoice and payment history. Link an existing payment
  to avoid recording it twice. Duplicate detection uses date, signed amount,
  normalised description and occurrence within the file. Changing the export
  or overlapping identical transactions may require manual review. A voided
  import key is retained. Enter its correction manually.
- **Export full tax year** re-reads all invoice pages and ignores month, search
  and status filters. The Excel workbook and ZIP contain business and customer
  data. Protect downloaded files. Cash and bank are pooled. The trial balance
  covers movements in the selected period and does not include opening balances.
  The current year runs through today. Keep source records and receipts separately.
- **MTD cumulative** includes only completed standard periods beginning on
  6 April. Each row is cumulative, so do not sum them. This version does not
  cover calendar update periods, property, other income sources or tax adjustments.
  Review category suggestions, capital items and the business share of costs.
  The reserve percentage is a personal planning choice.
- This app does not submit returns or quarterly updates. Use compatible software
  that supports importing these records and check its column mapping. Preserve
  digital links by importing the data instead of retyping figures. Confirm any
  corrections to previously submitted periods in the filing software.

[HMRC digital record keeping](https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/create-digital-records)
· [Quarterly updates](https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/send-quarterly-updates)
· [Income and expense categories](https://www.gov.uk/government/publications/update-notice-for-making-tax-digital-for-income-tax/making-tax-digital-for-income-tax-update-notice)
· [Choosing software](https://www.gov.uk/guidance/choose-the-right-software-for-making-tax-digital-for-income-tax)

The browser export loads a local copy of fflate 0.8.4 from the version in
functions/package-lock.json, with the MIT licence in admin/vendor.

### Supplier bills

Use Finance → Supplier bills → Add bill. Choose a PDF, PNG or JPEG up to
6 MiB, or enter the details manually. Selecting a document sends it to the
authenticated studioBills function. Text extraction covers the first five
PDF pages. For a PDF with little readable text, English OCR runs on the first
page only. Image files use the same OCR engine. Check the supplier, reference,
dates and gross GBP amount before saving. The app reuses contacts and expense
categories from previous bills. Email forwarding is off.

- Bills and credits are stored under websiteStudioPrivate/cashbook/bills.
  The separate private Google Cloud Storage bucket
  wearglasgow-private-bills-698396098493 stores original files on save only.
  Keep uniform bucket access and public access prevention enabled. The runtime
  identity needs object read, create and delete access. Downloads require
  studio admin authentication. Back up both Firestore and original files.
- Deploy studioBills and studioInvoices together from the website-contact
  codebase. Dependencies include local English language data and native PDF
  and image libraries. Install from the lockfile with optional dependencies.
- Outstanding and overdue figures cover all dates. Select a bill to record
  full or partial payments, apply credit notes up to the remaining balance,
  or download the original. To correct a bill, void its payments and credits,
  cancel it and re-enter the correct details. Keep cancelled originals separately
  before reusing the same reference. Use Supplier refund for cash actually returned.
- Only payments enter cash-basis expenses. Choose the correct supplier bill
  and confirm the match. Link payments already recorded manually.
  Credit notes reduce what is owed.
- Full tax-year ZIPs can include original supplier files. If a large export
  exceeds available device memory, export without originals and download
  documents from the bill records separately. Keep downloaded files secure.


### Reviewing a business statement

- **Review matches** opens up to 25 unambiguous, full-balance invoice and bill
  matches. Check the dates and amounts, select payments and confirm the batch.
  Firebase commits the batch in one transaction. If another admin changed
  a balance or already approved a payment, refresh Finance and review again.
- **Needs attention** includes partial payments, matches based only on value,
  duplicates and unrecognised entries. For a manual entry with the same date,
  direction and amount, choose **Link existing payment** and verify its description.
  A link updates the bank reference without posting cash again. Skipped rows
  stay unresolved. Restore them under **Skipped**.
- Previous active expense descriptions and paid supplier bills suggest a
  category for a matching payee. Conflicting categories require review.
  Choose **Owner’s drawings** for personal withdrawals or **Transfer in/out**
  for funds moving between accounts. **Non-deductible cost** reduces cash profit
  and is excluded from the Self Assessment and MTD expense totals.
- **Check balances** compares the imported movements, opening and closing
  balances and matched entries. The review covers the first through last
  transaction dates in the file. Verify the period and balances against the
  monthly statement. When consistent CSV running balances are available,
  the first movement is reversed to calculate the opening balance. Enter
  missing balances by hand. Investigate other cashbook entries in the same
  date range. Mark cash or unrelated account entries **Outside statement**
  for this review only. A zero difference alone cannot complete reconciliation.
- Download the reconciliation CSV before clearing the statement. It includes
  the statement descriptions, so keep it private. Statement data, skipped
  items and local exclusions are cleared when leaving Finance. Re-importing
  the statement rebuilds the review from posted matches.
- Use the missing receipt count in the cashbook to find unverified expenses.
  An original attached to the linked supplier bill counts as a receipt.
  Use **Add receipt** to save a PDF or image privately with an expense.
  The full-year ZIP can include the originals, and Review flags missing files.

The bank importer loads the local PDF.js 5.4.296 legacy browser build and
worker on demand from admin/vendor. Both are from pdfjs-dist in the functions
lockfile and distributed under the Apache 2.0 licence in pdfjs-LICENSE.txt.
This reader extracts text positions locally, separately from supplier OCR.

### Paid receipts

Deploy the updated `studioBills` function before publishing the admin files.
In **Finance → Scan receipt**, take a photo or choose a saved image or PDF.
Selecting a file sends it to the private reader. The app keeps the original
JPEG, PNG or PDF up to 6 MB. Larger photos and other browser-readable images
up to 30 MB are converted to JPEG on the device. Enlarge the preview to check
the text, and keep the paper or original file if needed.

Check the shop, actual date paid, business portion in GBP and category.
The reader suggests categories from printed words and previous payments at
the same supplier. It leaves ambiguous categories for review. Check tax
allowability separately. For unpaid bills or credits, use Supplier bills.

Payments of the same amount within five days appear as possible matches.
Use **Attach to this payment** for a purchase already recorded, or **Add receipt**
in the cashbook for any other existing expense. Only create a new expense
when the purchase is missing. Link a later statement import to the existing
payment. The full tax-year ZIP includes files under `Receipts/` when
**Include supplier documents and receipts** is selected.
