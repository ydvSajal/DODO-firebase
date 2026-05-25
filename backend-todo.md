# TaskFlow Backend Integration Guide & TODO

This document outlines the step-by-step roadmap to connect the TaskFlow PWA to a persistent cloud backend. Because you are choosing between **Firebase** and **Supabase**, we have provided complete instructions, schemas, security policies, and code changes for **both options**.

Once you select your provider, follow the corresponding path to replace the temporary mock code in `src/db.js`.

---

## Option A: The Firebase Path (Recommended for Real-time SPAs)

Firebase is excellent for real-time document syncing using websockets under the hood, and its SDK supports automatic offline caching.

### 1. Firebase Console Configuration
1. Go to the [Firebase Console](https://console.firebase.google.com/) and create a new project named **TaskFlow**.
2. **Enable Firestore Database**:
   - Go to Build > Firestore Database and click **Create Database**.
   - Start in Test Mode or Production Mode (see security rules below).
   - Select a database location close to your users.
3. **Enable Authentication**:
   - Go to Build > Authentication > Get Started.
   - Under **Sign-in method**, enable **Google** (configure consent screen credentials).
   - Enable **Anonymous** provider (essential for quick guest log-ins).
4. **Register Web App**:
   - Click the web icon (`</>`) on the project overview page to register a Web App.
   - Copy the `firebaseConfig` object (you will need this in `src/db.js`).

### 2. Install the Firebase SDK
Run this command in the project directory:
```bash
npm install firebase
```

### 3. Firestore Collection Schema
Create a collection named `users`. Inside each user document, create a subcollection named `tasks`.
* **Path**: `users/{uid}/tasks/{taskId}`
* **Document Fields**:
  ```json
  {
    "title": "Task Name",
    "completed": false,
    "starred": false,
    "priority": "medium",
    "tag": "work",
    "color": "#ff6b6b",
    "emoji": "🌐",
    "dueDate": "2026-05-25",
    "dueTime": "09:00",
    "reminderSet": true,
    "sortIndex": 0,
    "createdAt": "Timestamp",
    "updatedAt": "Timestamp"
  }
  ```

### 4. Firestore Security Rules
Paste these rules in the Firestore **Rules** tab to restrict read/write access so users can only view and edit their own tasks:
```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/tasks/{taskId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

### 5. Firebase Code Replacement for `src/db.js`
Replace the contents of `src/db.js` with the following code (insert your config keys):
```javascript
import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  signInAnonymously as fbSignInAnonymously, 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut as fbSignOut, 
  onAuthStateChanged 
} from 'firebase/auth';
import { 
  getFirestore, 
  collection, 
  doc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  writeBatch,
  query, 
  orderBy, 
  onSnapshot,
  enableIndexedDbPersistence
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const firestore = getFirestore(app);

// Enable Offline Persistence (Essential for PWA compliance)
enableIndexedDbPersistence(firestore).catch((err) => {
  if (err.code == 'failed-precondition') {
    console.warn('Offline persistence failed: Multiple tabs open.');
  } else if (err.code == 'unimplemented') {
    console.warn('Offline persistence is not supported by this browser.');
  }

  ---

  ## Deploying to Firebase Hosting (quick guide)

  I added `firebase.json` (serves the built Vite output from `dist`) and `.firebaserc` (project alias placeholder).

  Follow these steps locally to finish setup and deploy:

  1. Install the Firebase CLI (you can use `npx` to avoid global install):

  ```bash
  npm install -g firebase-tools   # optional global install
  # or run via npx without installing globally
  npx firebase --version
  ```

  2. Login to Firebase from your machine (opens browser):

  ```bash
  npx firebase login
  ```

  3. Set your project id in `.firebaserc` or run init to select the project:

  ```bash
  npx firebase init hosting
  # When prompted, choose the existing project and set the public directory to `dist`.
  ```

  4. Build the app and deploy:

  ```bash
  npm run build
  npx firebase deploy --only hosting
  ```

  Notes:
  - Replace `REPLACE_WITH_YOUR_FIREBASE_PROJECT_ID` in `.firebaserc` with your real project id if you prefer not to run `firebase init` interactively.
  - If you prefer hosting the `public` folder, update `firebase.json` "public" value to `public` instead of `dist`.

});

let currentUser = null;
let currentTasksListener = null;

export const db = {
  // --- AUTH ---
  getUser: () => currentUser,

  subscribeAuth: (callback) => {
    return onAuthStateChanged(auth, (user) => {
      if (user) {
        currentUser = {
          uid: user.uid,
          isAnonymous: user.isAnonymous,
          displayName: user.displayName || 'Guest User'
        };
      } else {
        currentUser = null;
      }
      callback(currentUser);
    });
  },

  signInAnonymously: () => fbSignInAnonymously(auth),

  signInWithGoogle: () => {
    const provider = new GoogleAuthProvider();
    return signInWithPopup(auth, provider);
  },

  signOut: () => fbSignOut(auth),

  // --- CRUD (Real-time Firestore) ---
  getTasks: async (userId) => {
    // Standard offline get is handled automatically by SDK cache, but we use subscribe for real-time
    return [];
  },

  subscribeTasks: (userId, callback) => {
    if (currentTasksListener) currentTasksListener(); // Unsubscribe previous listener

    const tasksColRef = collection(firestore, 'users', userId, 'tasks');
    const q = query(tasksColRef, orderBy('sortIndex', 'asc'));

    currentTasksListener = onSnapshot(q, (snapshot) => {
      const tasks = [];
      snapshot.forEach((doc) => {
        tasks.push({ id: doc.id, ...doc.data() });
      });
      callback(tasks);
    }, (error) => {
      console.error('Firestore subscription error:', error);
    });

    return currentTasksListener;
  },

  addTask: async (userId, taskData) => {
    const tasksColRef = collection(firestore, 'users', userId, 'tasks');
    const newTask = {
      title: taskData.title || 'Untitled Task',
      completed: false,
      starred: false,
      priority: taskData.priority || 'medium',
      tag: taskData.tag || '',
      color: taskData.color || '#ff6b6b',
      emoji: taskData.emoji || '📋',
      dueDate: taskData.dueDate || '',
      dueTime: taskData.dueTime || '',
      reminderSet: taskData.reminderSet || false,
      sortIndex: taskData.sortIndex || 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const docRef = await addDoc(tasksColRef, newTask);
    return { id: docRef.id, ...newTask };
  },

  updateTask: async (userId, taskId, updates) => {
    const taskDocRef = doc(firestore, 'users', userId, 'tasks', taskId);
    const docUpdates = {
      ...updates,
      updatedAt: new Date().toISOString()
    };
    await updateDoc(taskDocRef, docUpdates);
  },

  deleteTask: async (userId, taskId) => {
    const taskDocRef = doc(firestore, 'users', userId, 'tasks', taskId);
    await deleteDoc(taskDocRef);
  },

  updateTasksOrder: async (userId, orderedTasks) => {
    const batch = writeBatch(firestore);
    orderedTasks.forEach((task, idx) => {
      const docRef = doc(firestore, 'users', userId, 'tasks', task.id);
      batch.update(docRef, { sortIndex: idx });
    });
    await batch.commit();
  },

  // --- SETTINGS (Uses localStorage local preference overrides) ---
  getSettings: (userId) => {
    const raw = localStorage.getItem(`taskflow_settings_${userId}`);
    return raw ? JSON.parse(raw) : {
      theme: 'system',
      viewMode: 'list',
      ttsVoice: '',
      ttsRate: 1.0,
      ttsPitch: 1.0
    };
  },

  saveSettings: (userId, settings) => {
    const current = db.getSettings(userId);
    localStorage.setItem(`taskflow_settings_${userId}`, JSON.stringify({ ...current, ...settings }));
  }
};
```

---

## Option B: The Supabase Path (Recommended for PostgreSQL Relations)

Supabase provides an open-source Firebase alternative using a real relational PostgreSQL database.

### 1. Supabase Dashboard Configuration
1. Create an account and project on [Supabase](https://supabase.com/).
2. **Create the `tasks` Table**:
   - Go to Table Editor > Create a new table.
   - Name the table: `tasks`.
   - Enable **Row Level Security (RLS)** (essential!).
   - Enable **Realtime** under the table settings.
   - Define columns as follows:
     - `id`: uuid, Primary Key (default: `gen_random_uuid()`)
     - `user_id`: uuid, foreign key pointing to `auth.users.id` (default: `auth.uid()`)
     - `title`: text
     - `completed`: boolean (default: `false`)
     - `starred`: boolean (default: `false`)
     - `priority`: text (default: `'medium'`)
     - `tag`: text (default: `''`)
     - `color`: text (default: `'#ff6b6b'`)
     - `emoji`: text (default: `'📋'`)
     - `due_date`: text (default: `''`)
     - `due_time`: text (default: `''`)
     - `reminder_set`: boolean (default: `false`)
     - `sort_index`: int8 (default: `0`)
     - `created_at`: timestamptz (default: `now()`)
     - `updated_at`: timestamptz (default: `now()`)
3. **Enable Auth Providers**:
   - Go to Authentication > Providers.
   - Enable **Google** (add Client ID/Secret from Google Developer console).
   - Enable **Anonymous Sign-In** under Authentication > Providers > Email (or general config depending on Supabase version).

### 2. Install the Supabase SDK
Run this command in the project directory:
```bash
npm install @supabase/supabase-js
```

### 3. Row Level Security (RLS) Policies
Under Authentication > Policies (or Database > Policies), create a policy for the `tasks` table allowing users to CRUD their own data:
* **Policy Name**: `Users can access their own tasks`
* **Target Actions**: `ALL`
* **Using expression**: `auth.uid() = user_id`
* **With check expression**: `auth.uid() = user_id`

### 4. Supabase Code Replacement for `src/db.js`
Replace the contents of `src/db.js` with the following code (insert your project URL and anon key):
```javascript
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://YOUR_PROJECT_ID.supabase.co';
const supabaseKey = 'YOUR_ANON_PUBLIC_KEY';
const supabase = createClient(supabaseUrl, supabaseKey);

let currentUser = null;
let currentSubscription = null;

export const db = {
  // --- AUTH ---
  getUser: () => currentUser,

  subscribeAuth: (callback) => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user;
      if (user) {
        currentUser = {
          uid: user.id,
          isAnonymous: user.identities?.length === 0,
          displayName: user.user_metadata?.full_name || 'Guest User'
        };
      } else {
        currentUser = null;
      }
      callback(currentUser);
    });

    return () => subscription.unsubscribe();
  },

  signInAnonymously: () => supabase.auth.signInAnonymously(),

  signInWithGoogle: () => supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin
    }
  }),

  signOut: () => supabase.auth.signOut(),

  // --- CRUD (Real-time Supabase Postgres) ---
  getTasks: async (userId) => {
    const { data, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('user_id', userId)
      .order('sort_index', { ascending: true });
    
    if (error) {
      console.error('Error fetching tasks:', error);
      return [];
    }
    return data;
  },

  subscribeTasks: (userId, callback) => {
    // Unsubscribe previous
    if (currentSubscription) supabase.removeChannel(currentSubscription);

    // Initial Load
    db.getTasks(userId).then(tasks => callback(tasks));

    // Listen to changes in Postgres
    currentSubscription = supabase
      .channel('tasks-db-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` },
        () => {
          // Re-fetch all tasks when changes occur to keep local array synchronized
          db.getTasks(userId).then(tasks => callback(tasks));
        }
      )
      .subscribe();

    return () => supabase.removeChannel(currentSubscription);
  },

  addTask: async (userId, taskData) => {
    const newTask = {
      user_id: userId,
      title: taskData.title || 'Untitled Task',
      completed: false,
      starred: false,
      priority: taskData.priority || 'medium',
      tag: taskData.tag || '',
      color: taskData.color || '#ff6b6b',
      emoji: taskData.emoji || '📋',
      due_date: taskData.dueDate || '',
      due_time: taskData.dueTime || '',
      reminder_set: taskData.reminderSet || false,
      sort_index: taskData.sortIndex || 0
    };

    const { data, error } = await supabase
      .from('tasks')
      .insert([newTask])
      .select();

    if (error) throw error;
    // Map snake_case to frontend camelCase
    return {
      ...data[0],
      dueDate: data[0].due_date,
      dueTime: data[0].due_time,
      reminderSet: data[0].reminder_set,
      sortIndex: data[0].sort_index
    };
  },

  updateTask: async (userId, taskId, updates) => {
    // Map camelCase to snake_case
    const dbUpdates = {};
    if (updates.title !== undefined) dbUpdates.title = updates.title;
    if (updates.completed !== undefined) dbUpdates.completed = updates.completed;
    if (updates.starred !== undefined) dbUpdates.starred = updates.starred;
    if (updates.priority !== undefined) dbUpdates.priority = updates.priority;
    if (updates.tag !== undefined) dbUpdates.tag = updates.tag;
    if (updates.color !== undefined) dbUpdates.color = updates.color;
    if (updates.emoji !== undefined) dbUpdates.emoji = updates.emoji;
    if (updates.dueDate !== undefined) dbUpdates.due_date = updates.dueDate;
    if (updates.dueTime !== undefined) dbUpdates.due_time = updates.dueTime;
    if (updates.reminderSet !== undefined) dbUpdates.reminder_set = updates.reminderSet;
    if (updates.sortIndex !== undefined) dbUpdates.sort_index = updates.sortIndex;

    const { error } = await supabase
      .from('tasks')
      .update(dbUpdates)
      .eq('id', taskId)
      .eq('user_id', userId);

    if (error) throw error;
  },

  deleteTask: async (userId, taskId) => {
    const { error } = await supabase
      .from('tasks')
      .delete()
      .eq('id', taskId)
      .eq('user_id', userId);

    if (error) throw error;
  },

  updateTasksOrder: async (userId, orderedTasks) => {
    // Update batch in Supabase. You can make single updates sequentially
    // or run a Postgres function. Here we update sequentially:
    for (let i = 0; i < orderedTasks.length; i++) {
      await supabase
        .from('tasks')
        .update({ sort_index: i })
        .eq('id', orderedTasks[i].id)
        .eq('user_id', userId);
    }
  },

  // --- SETTINGS (Uses localStorage local preference overrides) ---
  getSettings: (userId) => {
    const raw = localStorage.getItem(`taskflow_settings_${userId}`);
    return raw ? JSON.parse(raw) : {
      theme: 'system',
      viewMode: 'list',
      ttsVoice: '',
      ttsRate: 1.0,
      ttsPitch: 1.0
    };
  },

  saveSettings: (userId, settings) => {
    const current = db.getSettings(userId);
    localStorage.setItem(`taskflow_settings_${userId}`, JSON.stringify({ ...current, ...settings }));
  }
};
```
