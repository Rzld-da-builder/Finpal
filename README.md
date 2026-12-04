# Finance Advisor – setup & deployment (free)

You will use three free services: **Firebase** (login + database), **GitHub** (stores the files), **Vercel** (puts the app online).
No credit card is needed for any of them. Total time: about 20–30 minutes.

---------------------------------------------------------------
## PART A – Create the free Firebase project (login + database)

1. Go to https://console.firebase.google.com and sign in with a Google account.
2. Click **Create a project** → name it (example: `finance-advisor`) → Continue.
   Turn **Google Analytics OFF** (not needed) → **Create project** → Continue.
3. **Turn on login.** Left menu: **Build → Authentication → Get started → Sign-in method → Email/Password**.
   Switch on the first toggle (Email/Password). Leave "Email link" OFF. Click **Save**.
   (If Firebase offers to "upgrade" to Identity Platform, do NOT upgrade.)
4. **Create the database.** Left menu: **Build → Firestore Database → Create database**.
   - Location: choose **asia-southeast2 (Jakarta)** (closest to Indonesia). It cannot be changed later.
   - Choose **Standard edition** if asked, and **Start in production mode** → **Create**.
5. **Add the security rules.** In Firestore, open the **Rules** tab, delete everything there,
   paste the full contents of the file `firestore.rules`, click **Publish**.
   (This makes every user able to read/write ONLY their own data.)
6. **Get your app settings.** Click the gear icon → **Project settings** → scroll to **Your apps** →
   click the web icon **`</>`** → nickname `finance-advisor` → **Register app**
   (do NOT tick "Firebase Hosting"). You will see a block called `firebaseConfig`.
7. Open the file `firebase-config.js` in any text editor (Notepad is fine) and replace each
   `PASTE_...` value with the matching value from Firebase. Keep the quotes. Save the file.

---------------------------------------------------------------
## PART B – Upload to GitHub and deploy on Vercel

8. Create a free account at https://github.com. Click **+ → New repository**, name it `finance-advisor`,
   choose Private or Public, click **Create repository**.
9. On the new repository page click **uploading an existing file**.
   Unzip the project first, then drag ALL its contents in so that `index.html` is at the top level
   (index.html, app.js, cloud.js, firebase-config.js, manifest.webmanifest, firestore.rules, README.md,
   and the folders `icons` and `vendor`). Click **Commit changes**.
10. Go to https://vercel.com → **Sign Up → Continue with GitHub** (choose the free **Hobby** plan).
11. Click **Add New… → Project** → find `finance-advisor` → **Import**.
    Framework Preset: **Other**. Leave Build Command / Output Directory empty. Click **Deploy**.
12. After about a minute you get a link like `https://finance-advisor-xxxx.vercel.app`. That is your live app.

Updating later: edit a file on GitHub (or upload a new version) → Vercel redeploys automatically.

Easier alternative to steps 8–12: go to https://app.netlify.com/drop and drag the unzipped folder onto the page.
Netlify gives you a free link instantly.

---------------------------------------------------------------
## PART C – Using the app

* **First time:** open your link → **Create account** → choose a 6-digit PIN → the app shows your **User ID**
  (looks like `FA-7K3Q-9XM2`). **Write it down.** Tick the box and continue.
* **Next times / other devices:** open the link → **Log in** with the User ID + PIN.
* **If you forget the User ID or PIN the account cannot be recovered** (no email is used). Keep both safe.
  Your User ID is also shown in the app under **Backup → Your account**.
* **iPhone app:** open your link in **Safari** → Share button → **Add to Home Screen**. It opens full-screen like an app.
  (A real App Store app costs US$99/year, so this is the zero-cost way.)
* **Move your old data:** in the OLD app open Backup → Copy backup. In the new app log in → Backup → paste into
  "Restore from backup" → Restore.
* Your data saves automatically (see the Saved / Saving… indicator at the top). Edits made offline are
  stored on the device and sync when the internet returns.

---------------------------------------------------------------
## Free-tier limits (all stay free for personal use)

| Service | What it does | Free limit |
|---|---|---|
| Firebase Authentication | Login with User ID + PIN | Email/password sign-in is free |
| Cloud Firestore | Stores your data | 1 GiB storage, 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day |
| Vercel (Hobby) | Hosts the website | Free for personal, non-commercial use; 100 GB bandwidth/month |
| GitHub | Stores the files | Free |
| SheetJS (bundled) | Excel export | Open source, no cost |
Normal use of this app is far below these limits. Stay on Firebase's free "Spark" plan and do not add a billing account.

## Security notes
* The Firebase settings in `firebase-config.js` are meant to be public. Your data is protected by the login and by `firestore.rules`.
* A 6-digit PIN is simple. Keep your User ID private, because the ID + PIN together unlock the account.
  Firebase blocks repeated wrong attempts for a while.
* Use "Log out" on shared devices, and untick "Keep me signed in".

## Troubleshooting
* "Sign-in is not enabled" → redo step 3.
* "Missing or insufficient permissions" / data won't save → redo step 5 (publish the rules).
* "Firebase config looks wrong" → re-check step 7 (no missing quotes, no leftover PASTE_ text).
* "unauthorized domain" → Firebase Console → Authentication → Settings → Authorized domains → Add your `.vercel.app` domain.
* Blank page after deploy → make sure `index.html` is at the top level of the GitHub repo, not inside a sub-folder.
