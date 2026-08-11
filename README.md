# Notifier (Remind)

A medication / meal / washroom reminder web app with spoken alerts, designed
for patients with a caregiver ("Family") setup view. Accounts are required:
each user's reminders, daily log, theme, and voice preference are stored in
Firebase (Auth + Firestore) and sync in real time across devices.

## Setup

1. Copy `firebase-config.example.js` to `firebase-config.js`.
2. Follow the steps inside that file: create a Firebase project, enable
   Email/Password authentication, create a Firestore database, and publish
   the security rules shown at the bottom of the file.
3. Paste your project's config values into `firebase-config.js`.
   This file is gitignored so real credentials never land in the repo.
4. Serve the folder with any static server, e.g.:

   ```
   python3 -m http.server 8756
   ```

   then open http://localhost:8756.
