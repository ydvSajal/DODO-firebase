// Database and Authentication Abstraction Layer
// Uses localStorage for local dev/testing, but structured identically to a real-time remote db.
import { useFirebase, auth as fbAuth, firestore as fbFirestore } from './firebase-config.js';
import { collection, getDocs, query, orderBy, onSnapshot, setDoc, doc, addDoc, updateDoc, deleteDoc, writeBatch, getDoc, enableIndexedDbPersistence } from 'firebase/firestore';
import { signInAnonymously as fbSignInAnonymously, signInWithPopup, GoogleAuthProvider, signOut as fbSignOut, onAuthStateChanged } from 'firebase/auth';

let currentUserId = localStorage.getItem('taskflow_uid') || 'mock-anonymous-uid';
let authCallbacks = [];
let taskCallbacks = {};

// Helper to generate IDs
const generateId = () => Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

// Default mock user
let currentUser = {
  uid: currentUserId,
  isAnonymous: currentUserId === 'mock-anonymous-uid' || currentUserId.startsWith('anon_'),
  displayName: currentUserId.startsWith('anon_') ? 'Guest User' : 'Sajal'
};

const localDb = {
  // --- AUTH FUNCTIONS ---
  getUser: () => currentUser,

  subscribeAuth: (callback) => {
    authCallbacks.push(callback);
    // Initial trigger
    callback(currentUser);
    return () => {
      authCallbacks = authCallbacks.filter(cb => cb !== callback);
    };
  },

  signInAnonymously: async () => {
    return new Promise((resolve) => {
      setTimeout(() => {
        const newUid = 'anon_' + generateId();
        currentUserId = newUid;
        localStorage.setItem('taskflow_uid', newUid);
        currentUser = {
          uid: newUid,
          isAnonymous: true,
          displayName: 'Guest User'
        };
        authCallbacks.forEach(cb => cb(currentUser));
        resolve(currentUser);
      }, 500); // Simulate network latency
    });
  },

  signInWithGoogle: async () => {
    return new Promise((resolve) => {
      setTimeout(() => {
        const googleUid = 'google_' + generateId();
        currentUserId = googleUid;
        localStorage.setItem('taskflow_uid', googleUid);
        currentUser = {
          uid: googleUid,
          isAnonymous: false,
          displayName: 'Sajal (Google)'
        };
        authCallbacks.forEach(cb => cb(currentUser));
        resolve(currentUser);
      }, 800); // Simulate network latency
    });
  },

  signOut: async () => {
    return new Promise((resolve) => {
      setTimeout(() => {
        currentUserId = 'mock-anonymous-uid';
        localStorage.setItem('taskflow_uid', currentUserId);
        currentUser = {
          uid: currentUserId,
          isAnonymous: true,
          displayName: 'Guest User'
        };
        authCallbacks.forEach(cb => cb(currentUser));
        resolve();
      }, 300);
    });
  },

  // --- CRUD HELPERS FOR TASKS ---
  getTasks: async (userId) => {
    const key = `taskflow_tasks_${userId || currentUserId}`;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  },

  saveTasks: (userId, tasks) => {
    const key = `taskflow_tasks_${userId || currentUserId}`;
    localStorage.setItem(key, JSON.stringify(tasks));
    
    // Notify subscribers
    const callbacks = taskCallbacks[userId || currentUserId] || [];
    callbacks.forEach(cb => cb(tasks));
  },

  subscribeTasks: (userId, callback) => {
    const uid = userId || currentUserId;
    if (!taskCallbacks[uid]) {
      taskCallbacks[uid] = [];
    }
    taskCallbacks[uid].push(callback);

    // Initial load
    db.getTasks(uid).then(tasks => callback(tasks));

    // Return unsubscribe function
    return () => {
      taskCallbacks[uid] = taskCallbacks[uid].filter(cb => cb !== callback);
    };
  },

  addTask: async (userId, taskData) => {
    const uid = userId || currentUserId;
    const tasks = await db.getTasks(uid);
    
    const newTask = {
      id: generateId(),
      title: taskData.title || 'Untitled Task',
      completed: false,
      starred: false,
      priority: taskData.priority || 'medium', // 'low' | 'medium' | 'high'
      tag: taskData.tag || '',
      color: taskData.color || '#e84b3a',
      emoji: taskData.emoji || '📋',
      dueDate: taskData.dueDate || '', // ISO date string
      dueTime: taskData.dueTime || '', // 24h format
      reminderSet: taskData.reminderSet !== undefined ? taskData.reminderSet : false,
      sortIndex: tasks.length,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...taskData
    };

    tasks.push(newTask);
    db.saveTasks(uid, tasks);
    return newTask;
  },

  updateTask: async (userId, taskId, updates) => {
    const uid = userId || currentUserId;
    const tasks = await db.getTasks(uid);
    let updatedTask = null;

    const newTasks = tasks.map(task => {
      if (task.id === taskId) {
        updatedTask = {
          ...task,
          ...updates,
          updatedAt: new Date().toISOString()
        };
        return updatedTask;
      };
      return task;
    });

    db.saveTasks(uid, newTasks);
    return updatedTask;
  },

  deleteTask: async (userId, taskId) => {
    const uid = userId || currentUserId;
    const tasks = await db.getTasks(uid);
    const taskToDelete = tasks.find(t => t.id === taskId);
    const newTasks = tasks.filter(task => task.id !== taskId);
    
    // Re-adjust sort indices to be clean sequential numbers
    const reorderedTasks = newTasks.map((t, idx) => ({ ...t, sortIndex: idx }));
    
    db.saveTasks(uid, reorderedTasks);
    return taskToDelete;
  },

  // Save multiple tasks (for reordering)
  updateTasksOrder: async (userId, orderedTasks) => {
    const uid = userId || currentUserId;
    db.saveTasks(uid, orderedTasks);
    return orderedTasks;
  },

  // --- GENERAL SETTINGS ---
  getSettings: (userId) => {
    const key = `taskflow_settings_${userId || currentUserId}`;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {
      theme: 'system', // 'system' | 'light' | 'dark'
      viewMode: 'list', // 'list' | 'box'
      ttsVoice: '',
      ttsRate: 1.0,
      ttsPitch: 1.0
    };
  },

  saveSettings: (userId, settings) => {
    const key = `taskflow_settings_${userId || currentUserId}`;
    const current = db.getSettings(userId);
    localStorage.setItem(key, JSON.stringify({ ...current, ...settings }));
  }
};

// Firestore-backed implementation (uses modular SDK functions)
const firebaseDb = {
  getUser: () => currentUser,

  subscribeAuth: (callback) => {
    if (!useFirebase) return localDb.subscribeAuth(callback);
    const pushCurrentUser = (user) => {
      if (user) {
        currentUserId = user.uid;
        currentUser = { uid: user.uid, isAnonymous: user.isAnonymous, displayName: user.displayName || 'User' };
      } else {
        currentUserId = 'mock-anonymous-uid';
        currentUser = { uid: currentUserId, isAnonymous: true, displayName: 'Guest User' };
      }
      authCallbacks.forEach(cb => cb(currentUser));
      callback(currentUser);
    }

    const unsub = onAuthStateChanged(fbAuth, (user) => {
      if (user) {
        pushCurrentUser(user);
        return;
      }

      // No authenticated Firebase user yet; keep the app locked on the landing page.
      pushCurrentUser(null);
    });

    // If Firebase already has a session, push it immediately.
    if (fbAuth && fbAuth.currentUser) pushCurrentUser(fbAuth.currentUser);

    return () => unsub();
  },

  signInAnonymously: async () => {
    if (!useFirebase) return localDb.signInAnonymously();
    const res = await fbSignInAnonymously(fbAuth);
    const u = res.user;
    currentUserId = u.uid;
    currentUser = { uid: u.uid, isAnonymous: u.isAnonymous, displayName: u.displayName || 'Guest User' };
    return currentUser;
  },

  signInWithGoogle: async () => {
    if (!useFirebase) return localDb.signInWithGoogle();
    const provider = new GoogleAuthProvider();
    const result = await signInWithPopup(fbAuth, provider);
    const u = result.user;
    currentUserId = u.uid;
    currentUser = { uid: u.uid, isAnonymous: u.isAnonymous, displayName: u.displayName || 'User' };
    return currentUser;
  },

  signOut: async () => {
    if (!useFirebase) return localDb.signOut();
    await fbSignOut(fbAuth);
    return;
  },

  // --- CRUD HELPERS FOR TASKS (Firestore) ---
  getTasks: async (userId) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.getTasks(uid);
    const q = query(collection(fbFirestore, 'users', uid, 'tasks'), orderBy('sortIndex'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  saveTasks: async (userId, tasks) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.saveTasks(uid, tasks);
    const batch = writeBatch(fbFirestore);
    tasks.forEach(task => {
      const ref = doc(fbFirestore, 'users', uid, 'tasks', task.id);
      batch.set(ref, task);
    });
    await batch.commit();
    // Notify subscribers using local callbacks
    const callbacks = taskCallbacks[uid] || [];
    callbacks.forEach(cb => cb(tasks));
  },

  subscribeTasks: (userId, callback) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.subscribeTasks(uid, callback);
    const q = query(collection(fbFirestore, 'users', uid, 'tasks'), orderBy('sortIndex'));
    const unsub = onSnapshot(q, (snapshot) => {
      const tasks = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      callback(tasks);
    });
    return () => unsub();
  },

  addTask: async (userId, taskData) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.addTask(uid, taskData);
    const newTask = {
      id: generateId(),
      title: taskData.title || 'Untitled Task',
      completed: false,
      starred: false,
      priority: taskData.priority || 'medium',
      tag: taskData.tag || '',
      color: taskData.color || '#e84b3a',
      emoji: taskData.emoji || '📋',
      dueDate: taskData.dueDate || '',
      dueTime: taskData.dueTime || '',
      reminderSet: taskData.reminderSet !== undefined ? taskData.reminderSet : false,
      sortIndex: (await firebaseDb.getTasks(uid)).length,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...taskData
    };
    await setDoc(doc(fbFirestore, 'users', uid, 'tasks', newTask.id), newTask);
    return newTask;
  },

  updateTask: async (userId, taskId, updates) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.updateTask(uid, taskId, updates);
    const ref = doc(fbFirestore, 'users', uid, 'tasks', taskId);
    const updated = { ...updates, updatedAt: new Date().toISOString() };
    await updateDoc(ref, updated);
    const snap = await getDoc(ref);
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  },

  deleteTask: async (userId, taskId) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.deleteTask(uid, taskId);
    const ref = doc(fbFirestore, 'users', uid, 'tasks', taskId);
    const snap = await getDoc(ref);
    const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    await deleteDoc(ref);
    return data;
  },

  updateTasksOrder: async (userId, orderedTasks) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.updateTasksOrder(uid, orderedTasks);
    const batch = writeBatch(fbFirestore);
    orderedTasks.forEach(t => {
      const ref = doc(fbFirestore, 'users', uid, 'tasks', t.id);
      batch.update(ref, { sortIndex: t.sortIndex });
    });
    await batch.commit();
    return orderedTasks;
  },

  // Settings using a single doc per user
  getSettings: async (userId) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.getSettings(uid);
    const ref = doc(fbFirestore, 'users', uid, 'meta', 'settings');
    const snap = await getDoc(ref);
    return snap.exists() ? snap.data() : {
      theme: 'system',
      viewMode: 'list',
      ttsVoice: '',
      ttsRate: 1.0,
      ttsPitch: 1.0
    };
  },

  saveSettings: async (userId, settings) => {
    const uid = userId || currentUserId;
    if (!useFirebase) return localDb.saveSettings(uid, settings);
    const ref = doc(fbFirestore, 'users', uid, 'meta', 'settings');
    await setDoc(ref, settings, { merge: true });
  }
};

// Enable IndexedDB persistence for Firestore when available (improves offline PWA behavior)
if (useFirebase && fbFirestore) {
  enableIndexedDbPersistence(fbFirestore).catch((err) => {
    if (err?.code === 'failed-precondition') {
      console.warn('Firestore persistence failed: multiple tabs open.');
    } else if (err?.code === 'unimplemented') {
      console.warn('Firestore persistence is not available in this browser.');
    } else {
      console.warn('Error enabling Firestore persistence:', err);
    }
  });
}

export const db = useFirebase ? firebaseDb : localDb;
