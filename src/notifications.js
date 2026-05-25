// Notifications and Task Reminders Engine

let dbRef = null;
let checkInterval = null;
let ttsRef = null; // Reference to Text-to-Speech to read tasks on click

export const notifications = {
  init: (db, tts) => {
    dbRef = db;
    ttsRef = tts;

    // Start checking for due tasks every 15 seconds
    if (checkInterval) clearInterval(checkInterval);
    checkInterval = setInterval(() => {
      notifications.checkDueTasks();
    }, 15000);

    // Initial check
    setTimeout(() => {
      notifications.checkDueTasks();
    }, 2000);

    // Listen for messages from Service Worker (for Notification actions)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', async (event) => {
        if (!event.data || !event.data.action) return;

        const { action, taskId } = event.data;
        const user = dbRef.getUser();
        if (!user) return;

        if (action === 'complete') {
          await dbRef.updateTask(user.uid, taskId, { completed: true });
          notifications.showToast('Task marked as completed');
        } else if (action === 'snooze10') {
          await notifications.snoozeTask(taskId, 10);
        } else if (action === 'snooze30') {
          await notifications.snoozeTask(taskId, 30);
        } else if (action === 'read') {
          // Speak task
          const tasks = await dbRef.getTasks(user.uid);
          const task = tasks.find(t => t.id === taskId);
          if (task && ttsRef) {
            ttsRef.speak(task.title);
          }
        }
      });
    }
  },

  requestPermission: async () => {
    if (!('Notification' in window)) {
      console.warn('Notifications not supported in this browser.');
      return 'denied';
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    return permission;
  },

  checkDueTasks: async () => {
    if (!dbRef) return;
    const user = dbRef.getUser();
    if (!user) return;

    const tasks = await dbRef.getTasks(user.uid);
    const now = new Date();
    
    // Format local date YYYY-MM-DD
    const localDate = now.getFullYear() + '-' + 
      String(now.getMonth() + 1).padStart(2, '0') + '-' + 
      String(now.getDate()).padStart(2, '0');
    
    // Format local time HH:MM
    const localTime = String(now.getHours()).padStart(2, '0') + ':' + 
      String(now.getMinutes()).padStart(2, '0');

    for (const task of tasks) {
      if (task.completed || !task.reminderSet || !task.dueDate) continue;

      // Check if task is due
      // Exact matching or past due (in case the app was closed)
      const taskDueStr = `${task.dueDate}T${task.dueTime || '00:00'}`;
      const taskDueDateObj = new Date(taskDueStr);
      
      // If task due date is past or equal to now
      if (taskDueDateObj <= now) {
        // Trigger notification
        notifications.trigger(task);
        
        // Mark reminder as fired so we don't repeat-fire
        await dbRef.updateTask(user.uid, task.id, { reminderSet: false });
      }
    }
  },

  trigger: (task) => {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      // Fallback: Custom audio or browser alert if notification blocked/default
      console.log(`[Reminder Fallback] Task due: ${task.title}`);
      notifications.showLocalAlert(task);
      return;
    }

    const title = `TaskFlow Reminder: ${task.emoji || '📋'}`;
    const options = {
      body: task.title + (task.tag ? ` [${task.tag}]` : ''),
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: task.id,
      renotify: true,
      requireInteraction: true,
      data: { taskId: task.id },
      actions: [
        { action: 'complete', title: 'Complete ✅' },
        { action: 'snooze10', title: 'Snooze 10m ⏰' },
        { action: 'read', title: 'Read Task 🔊' }
      ]
    };

    // Try service worker notification for rich actions
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then((registration) => {
        registration.showNotification(title, options);
      }).catch(err => {
        console.error('Service worker not ready for notification, fallback to window Notification:', err);
        new Notification(title, options);
      });
    } else {
      // Fallback window notification
      const notification = new Notification(title, {
        body: options.body,
        icon: options.icon,
        data: options.data
      });
      notification.onclick = () => {
        window.focus();
        if (ttsRef) ttsRef.speak(task.title);
      };
    }
  },

  snoozeTask: async (taskId, minutes) => {
    if (!dbRef) return;
    const user = dbRef.getUser();
    if (!user) return;

    const tasks = await dbRef.getTasks(user.uid);
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    // Calculate new due time
    const now = new Date();
    const newTimeObj = new Date(now.getTime() + minutes * 60000);

    const newDateStr = newTimeObj.getFullYear() + '-' + 
      String(newTimeObj.getMonth() + 1).padStart(2, '0') + '-' + 
      String(newTimeObj.getDate()).padStart(2, '0');
    
    const newTimeStr = String(newTimeObj.getHours()).padStart(2, '0') + ':' + 
      String(newTimeObj.getMinutes()).padStart(2, '0');

    await dbRef.updateTask(user.uid, taskId, {
      dueDate: newDateStr,
      dueTime: newTimeStr,
      reminderSet: true
    });

    notifications.showToast(`Snoozed for ${minutes} minutes`);
  },

  showLocalAlert: (task) => {
    // Play a gentle beep sound
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const oscillator = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      oscillator.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      oscillator.type = 'sine';
      oscillator.frequency.value = 523.25; // C5
      gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
      oscillator.start();
      oscillator.stop(audioCtx.currentTime + 0.3);
    } catch (e) {
      console.log('Audio Context failed to play sound');
    }

    // Custom in-app dialog notification
    const reminderBox = document.createElement('div');
    reminderBox.className = 'in-app-reminder';
    reminderBox.style.cssText = `
      position: fixed;
      bottom: 24px;
      right: 24px;
      background: #1c1c1e;
      color: #ffffff;
      padding: 16px;
      border-radius: 12px;
      box-shadow: 0 8px 32px rgba(0,0,0,0.3);
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 12px;
      width: 320px;
      font-family: 'DM Mono', monospace;
      font-size: 13px;
      border-left: 4px solid #e84b3a;
      animation: slideInReminder 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    `;

    reminderBox.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong style="color:#ff6b6b; font-family:'Syne', sans-serif;">⏰ REMINDER</strong>
        <span class="close-reminder-btn" style="cursor:pointer; opacity:0.6;">✕</span>
      </div>
      <div>${task.emoji} <strong>${task.title}</strong></div>
      <div style="display:flex; gap:8px; margin-top:4px;">
        <button class="reminder-action-btn complete-btn" style="flex:1; background:#27ae60; color:#fff; border:none; padding:6px; border-radius:6px; cursor:pointer;">Done</button>
        <button class="reminder-action-btn snooze-btn" style="flex:1; background:#f5a623; color:#111; border:none; padding:6px; border-radius:6px; cursor:pointer;">Snooze 10m</button>
        <button class="reminder-action-btn speak-btn" style="background:#3a7bd5; color:#fff; border:none; width:32px; border-radius:6px; cursor:pointer;">🔊</button>
      </div>
    `;

    // Append keyframe styles dynamically
    if (!document.getElementById('reminder-animation-styles')) {
      const styleSheet = document.createElement('style');
      styleSheet.id = 'reminder-animation-styles';
      styleSheet.innerText = `
        @keyframes slideInReminder {
          from { transform: translateY(100px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
      `;
      document.head.appendChild(styleSheet);
    }

    document.body.appendChild(reminderBox);

    const closeBtn = reminderBox.querySelector('.close-reminder-btn');
    closeBtn.onclick = () => reminderBox.remove();

    const completeBtn = reminderBox.querySelector('.complete-btn');
    completeBtn.onclick = async () => {
      const user = dbRef.getUser();
      await dbRef.updateTask(user.uid, task.id, { completed: true });
      reminderBox.remove();
      notifications.showToast('Task marked as completed');
    };

    const snoozeBtn = reminderBox.querySelector('.snooze-btn');
    snoozeBtn.onclick = async () => {
      await notifications.snoozeTask(task.id, 10);
      reminderBox.remove();
    };

    const speakBtn = reminderBox.querySelector('.speak-btn');
    speakBtn.onclick = () => {
      if (ttsRef) ttsRef.speak(task.title);
    };

    // Auto dismiss after 10s if not interacted
    setTimeout(() => {
      if (reminderBox.parentElement) {
        reminderBox.remove();
      }
    }, 15000);
  },

  showToast: (message) => {
    // Utility function to dispatch Toast events that the main controller can listen to
    const event = new CustomEvent('app-toast', { detail: { message } });
    window.dispatchEvent(event);
  }
};
