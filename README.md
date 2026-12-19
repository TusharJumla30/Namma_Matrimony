# Saath Matrimony (Netlify edition)

Customer site at `/`, manager site at `/manager`. Data lives in Netlify DB (Postgres), so every phone and laptop shares it.

## Deploy to your Netlify account
Netlify must build the functions, so deploy from Git or with the CLI (not drag-and-drop).

1. Put this folder in a GitHub repository, then in Netlify choose **Add new site > Import an existing project**.
   (Or run `npm i -g netlify-cli`, `netlify login`, `netlify init`, `netlify deploy --prod`.)
2. Netlify DB: the `@netlify/neon` package in this project makes Netlify create the database on first deploy
   (it sets `NETLIFY_DATABASE_URL`). Check **Site > Extensions / Database** that it exists. Tables are created automatically.
3. Site configuration > Environment variables. Add all of these (mark keys as secret):

| Name | Value |
|---|---|
| `OTP_SECRET` | any random string of 32+ characters (e.g. from a password generator) |
| `MANAGER_EMAILS` | `tushar.jumla@gmail.com,karthikjumla11@gmail.com,tusharjumla24@gmail.com` |
| `MANAGER_INITIAL_PASSWORD` | the temporary manager password |
| `RESEND_API_KEY` | from resend.com > API Keys |
| `EMAIL_FROM` | e.g. `Saath Matrimony <noreply@yourdomain.com>` (domain must be verified in Resend) |
| `MSG91_AUTH_KEY` | from MSG91 > Authkey |
| `MSG91_TEMPLATE_ID` | approved OTP template id (see below) |

4. Trigger a redeploy. The three managers are created on the first request.
5. Open `/manager`, log in with the temporary password. **You are forced to choose a new one (10+ characters).**
   After all three managers have changed it, delete `MANAGER_INITIAL_PASSWORD` from Netlify.

## Payment, chat and phone numbers (manager controls)
On each match card in the manager dashboard, under **Payment and contact**:
1. Contact the couple, collect the fee yourself, then press **Mark payment received** (add a note such as the UPI reference).
2. Switch **Chat window** ON to open a chat for the couple. They see an "Open chat" button on their match card.
3. Switch **Show phone numbers** ON to show each person the other's number (in the chat header and on the card).
Both switches stay locked until payment is marked. Undoing payment, or either person removing their like, closes chat and hides numbers again.
Messages are checked every 4 seconds while the chat is open. The chat tells users the manager can read it, and the manager can open any couple's chat from the match card.
Payments are recorded by hand; no payment gateway is connected.

## Setting up the two message services
- **Resend:** add and verify a domain you own (DNS records). Without a verified domain Resend only delivers to your own address.
- **MSG91:** complete DLT registration (required for SMS in India), then create an OTP template
  containing the variable `##OTP##`, e.g. `Your Saath Matrimony code is ##OTP##. Valid for 10 minutes.` Use its template id above.

## How verification works
Sign-up needs email, an Indian mobile number and a password. A 6-digit code is sent to the email and to the phone (10 minutes, 5 tries,
one resend a minute, 5 sends an hour). Until both are verified a customer cannot create a profile, search or like.
Password reset uses an emailed code. Managers log in only at `/manager`, customers only at `/`.

## Local test
`npm install`, `npm test` (backend rules). `netlify dev` runs the site locally with real keys in a `.env` file (never commit it).
