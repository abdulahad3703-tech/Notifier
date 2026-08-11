// ─────────────────────────────────────────────────────────────
// FIREBASE SETUP — copy this file to firebase-config.js and
// replace the placeholder values with your own project's config.
// firebase-config.js is gitignored so real values never get committed.
// ─────────────────────────────────────────────────────────────
// 1. Go to https://console.firebase.google.com and create a project (free).
// 2. In the project, click the "</>" (web) icon to register a web app.
//    You don't need Hosting — just registering the app is enough.
// 3. Firebase will show you a config object like the one below.
//    Copy your real values in here.
// 4. In the Firebase console, go to Build > Authentication > Sign-in method
//    and enable "Email/Password".
// 5. Go to Build > Firestore Database > Create database, then publish the
//    security rules at the bottom of this file.

const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// Only initialize if the placeholders have been replaced.
if (typeof firebase !== 'undefined' && firebaseConfig.apiKey !== 'YOUR_API_KEY') {
  firebase.initializeApp(firebaseConfig);
  window.firebaseReady = true;
} else {
  window.firebaseReady = false;
}

// ─────────────────────────────────────────────────────────────
// Firestore security rules (Build > Firestore Database > Rules)
// so each person can only read/write their own data:
//
// rules_version = '2';
// service cloud.firestore {
//   match /databases/{database}/documents {
//     match /users/{userId}/{document=**} {
//       allow read, write: if request.auth != null && request.auth.uid == userId;
//     }
//   }
// }
//
// The {document=**} wildcard matters: reminders and daily logs live in
// subcollections (users/{uid}/reminders, users/{uid}/dailyLog), which the
// plain /users/{userId} rule would NOT cover.
// ─────────────────────────────────────────────────────────────
