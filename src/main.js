// TaskFlow PWA — Main Application Controller
import { db } from './db.js';
import { tts } from './tts.js';
import { calendar } from './calendar.js';
import { notifications } from './notifications.js';
import { pwa } from './sw-register.js';
import Sortable from 'sortablejs';
import './style.css';

// --- STATE MANAGEMENT ---
let currentTasks = [];
let currentFilter = 'all';
let currentFilterType = 'main'; // 'main', 'priority', 'tag'
let currentFilterVal = '';
let selectedCalendarDate = '';
let searchQuery = '';
let selectedBulkTasks = new Set();
let isBulkMode = false;
let deleteBackupTask = null;
let deleteBackupTimeout = null;
let selectedTaskId = null;

let sortableList = null;
let sortableBox = null;
let uiListenersInitialized = false;

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
  // Initialize PWA and modules
  pwa.init();
  setupUIEventListeners();
  db.subscribeAuth(onAuthStateChanged);

  const landingGoogleBtn = document.getElementById('landing-google-btn');
  const landingNavGoogleBtn = document.getElementById('landing-nav-google-btn');
  const landingNavLoginBtn = document.getElementById('landing-nav-login-btn');
  const landingScrollBtn = document.getElementById('landing-scroll-btn');

  const triggerGoogleLogin = async () => {
    showToast('Signing in with Google...');
    await db.signInWithGoogle();
  };

  if (landingGoogleBtn) landingGoogleBtn.onclick = triggerGoogleLogin;
  if (landingNavGoogleBtn) landingNavGoogleBtn.onclick = triggerGoogleLogin;
  if (landingNavLoginBtn) landingNavLoginBtn.onclick = triggerGoogleLogin;

  if (landingScrollBtn) {
    landingScrollBtn.onclick = () => {
      document.getElementById('app-start')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  }
  
  // Custom Toast listener
  window.addEventListener('app-toast', (e) => {
    showToast(e.detail.message, e.detail.actionText, e.detail.actionCallback);
  });
});

// Runs whenever authentication state changes
function onAuthStateChanged(user) {
  const isRealUser = Boolean(user && user.uid && user.uid !== 'mock-anonymous-uid');
  document.body.classList.toggle('app-locked', !isRealUser);

  // Update initials in avatar
  const initials = document.getElementById('auth-initials');
  if (initials) {
    initials.innerText = user.displayName ? user.displayName.substring(0, 1).toUpperCase() : 'G';
  }

  // Update profile menu details
  const nameEl = document.getElementById('auth-user-name');
  const emailEl = document.getElementById('auth-user-email');
  const googleBtn = document.getElementById('btn-login-google');
  const signoutBtn = document.getElementById('btn-signout');

  if (nameEl) nameEl.innerText = user.displayName;
  if (emailEl) emailEl.innerText = user.isAnonymous ? 'Anonymous Session' : 'Logged in';
  
  if (user.isAnonymous) {
    googleBtn?.classList.remove('hidden');
    signoutBtn?.classList.add('hidden');
  } else {
    googleBtn?.classList.add('hidden');
    signoutBtn?.classList.remove('hidden');
  }

  if (isRealUser) {
    // Load and subscribe to tasks for this user
    db.subscribeTasks(user.uid, (tasks) => {
      currentTasks = tasks;
      
      // Auto re-sort tasks by sortIndex
      currentTasks.sort((a, b) => (a.sortIndex || 0) - (b.sortIndex || 0));

      // Starred tasks float to the top
      currentTasks.sort((a, b) => {
        if (a.starred && !b.starred) return -1;
        if (!a.starred && b.starred) return 1;
        return 0;
      });

      renderApp();
    });

    // Load settings
    const settings = db.getSettings(user.uid);
    applyTheme(settings.theme || 'system');
    toggleViewMode(settings.viewMode || 'list');
  } else {
    currentTasks = [];
    applyTheme('system');
    toggleViewMode('list');
    renderApp();
  }

  // Init voice and notifications
  tts.init(db);
  notifications.init(db, tts);
  calendar.init(onCalendarDateSelected);
  
  if (!uiListenersInitialized) {
    uiListenersInitialized = true;
    setupUIEventListeners();
  }
}

// --- CORE RENDERING ---
function renderApp() {
  const filtered = getFilteredTasks();
  
  // Render View 1 (List) or View 2 (Boxes) depending on active mode
  const listModeActive = document.getElementById('toggle-view-list').classList.contains('active');
  
  if (listModeActive) {
    renderListView(filtered);
  } else {
    renderBoxView(filtered);
  }

  // Render Sidebar details
  renderTagsSidebar(currentTasks);
  updateFilterCounts(currentTasks);
  updateOverdueBadge(currentTasks);

  // Render Calendar updates (always gets all tasks so dots reflect entire month status)
  calendar.render(currentTasks, selectedCalendarDate);

  // Empty state handling
  const emptyState = document.getElementById('empty-state');
  if (filtered.length === 0) {
    emptyState?.classList.remove('hidden');
  } else {
    emptyState?.classList.add('hidden');
  }

  // Sync details panel if a task is currently active/open
  if (selectedTaskId) {
    const activeTask = currentTasks.find(t => t.id === selectedTaskId);
    if (activeTask) {
      syncDetailsPanel(activeTask);
    } else {
      const detailsPanel = document.getElementById('task-details-panel');
      if (detailsPanel) detailsPanel.classList.add('hidden');
      selectedTaskId = null;
    }
  }
}

// Filter tasks based on selected filter, calendar date, and search query
function getFilteredTasks() {
  let list = [...currentTasks];

  // 1. Apply Search Query
  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    list = list.filter(t => t.title.toLowerCase().includes(q) || (t.tag && t.tag.toLowerCase().includes(q)));
  }

  // 2. Apply Calendar Date Filter (If view is Box & date selected)
  if (selectedCalendarDate) {
    list = list.filter(t => t.dueDate === selectedCalendarDate);
    return list; // Calendar date filter bypasses sidebar filters
  }

  // 3. Apply Sidebar Filter
  if (currentFilterType === 'main') {
    const todayStr = calendar.formatDateString(new Date());
    if (currentFilter === 'today') {
      list = list.filter(t => t.dueDate === todayStr);
    } else if (currentFilter === 'upcoming') {
      list = list.filter(t => t.dueDate && t.dueDate > todayStr);
    } else if (currentFilter === 'starred') {
      list = list.filter(t => t.starred);
    }
  } else if (currentFilterType === 'priority') {
    list = list.filter(t => t.priority === currentFilterVal);
  } else if (currentFilterType === 'tag') {
    list = list.filter(t => t.tag.toLowerCase() === currentFilterVal.toLowerCase());
  }

  return list;
}

// Renders List View
function renderListView(tasks) {
  const container = document.getElementById('list-items-container');
  const completedSection = document.getElementById('completed-section');
  const completedContainer = document.getElementById('completed-items-container');
  const completedCountLabel = document.getElementById('completed-count');

  if (!container) return;
  container.innerHTML = '';
  if (completedContainer) completedContainer.innerHTML = '';

  const activeTasks = tasks.filter(t => !t.completed);
  const completedTasks = tasks.filter(t => t.completed);

  // Helper function to render a single task item row
  const createTaskRow = (task) => {
    const row = document.createElement('div');
    row.className = `task-item ${task.completed ? 'completed' : ''} ${task.starred ? 'starred' : ''}`;
    row.dataset.id = task.id;
    
    // Add border left color matching task color swatch
    row.style.borderLeft = `4px solid ${task.color || 'var(--border-color)'}`;
    row.style.setProperty('--card-accent-color', task.color || 'var(--border-color)');

    // Bulk check indicator or drag handle
    const bulkCheckHtml = isBulkMode 
      ? `<div class="bulk-select-container">
           <input type="checkbox" class="bulk-select-check" ${selectedBulkTasks.has(task.id) ? 'checked' : ''}>
         </div>`
      : `<div class="drag-handle"><span></span><span></span><span></span></div>`;

    // Date/Time badge
    let dateBadgeHtml = '';
    if (task.dueDate && !task.completed) {
      const todayStr = calendar.formatDateString(new Date());
      const isOverdue = task.dueDate < todayStr || (task.dueDate === todayStr && task.dueTime && isTimePast(task.dueTime));
      const displayTime = task.dueTime ? ` @ ${formatTimeAMPM(task.dueTime)}` : '';
      const isToday = task.dueDate === todayStr;
      
      let badgeClass = 'task-badge-item';
      let badgeLabel = task.dueDate;

      if (isOverdue) {
        badgeClass += ' overdue';
        badgeLabel = `Overdue${displayTime}`;
      } else if (isToday) {
        badgeClass += ' today';
        badgeLabel = `Today${displayTime}`;
      } else {
        badgeLabel = `${formatShortDate(task.dueDate)}${displayTime}`;
      }
      
      dateBadgeHtml = `<span class="${badgeClass}">${badgeLabel}</span>`;
    }

    row.innerHTML = `
      ${bulkCheckHtml}
      
      <div class="checkbox-container">
        <input type="checkbox" class="real-checkbox" ${task.completed ? 'checked' : ''}>
        <span class="check-circle"></span>
      </div>

      <div class="task-content">
        <span class="task-emoji-icon">${task.emoji || '📋'}</span>
        <span class="task-title-text">${escapeHtml(task.title)}</span>
        <div class="task-badges">
          ${dateBadgeHtml}
          ${task.tag ? `<span class="task-badge-item">${escapeHtml(task.tag)}</span>` : ''}
        </div>
      </div>

      <div class="task-actions">
        <button class="task-act-btn tts-btn" title="Speak task">🔊</button>
        <button class="task-act-btn star-btn" title="Star task">★</button>
      </div>
    `;

    // Add Swipe Events for mobile swipe-to-complete
    setupSwipeGesture(row, task);

    // Click on row (excluding controls) opens Edit modal
    row.addEventListener('click', (e) => {
      if (e.target.closest('.checkbox-container') || 
          e.target.closest('.task-actions') || 
          e.target.closest('.drag-handle') ||
          e.target.closest('.bulk-select-container')) return;
      
      openTaskModal(task);
    });

    // Checkbox click
    const cb = row.querySelector('.real-checkbox');
    cb.onchange = (e) => {
      // Add brief delay for checkbox scaling animation
      setTimeout(() => {
        db.updateTask(null, task.id, { completed: e.target.checked });
      }, 180);
    };

    // Star click
    const starBtn = row.querySelector('.star-btn');
    starBtn.onclick = () => {
      db.updateTask(null, task.id, { starred: !task.starred });
    };

    // TTS click
    const ttsBtn = row.querySelector('.tts-btn');
    ttsBtn.onclick = () => {
      if (ttsBtn.classList.contains('active-speaking')) {
        tts.stop();
        ttsBtn.classList.remove('active-speaking');
      } else {
        // Reset others
        document.querySelectorAll('.tts-btn').forEach(btn => btn.classList.remove('active-speaking'));
        ttsBtn.classList.add('active-speaking');
        tts.speak(task.title, null, () => {
          ttsBtn.classList.remove('active-speaking');
        });
      }
    };

    // Bulk check click
    if (isBulkMode) {
      const bulkCheck = row.querySelector('.bulk-select-check');
      bulkCheck.onchange = (e) => {
        if (e.target.checked) {
          selectedBulkTasks.add(task.id);
        } else {
          selectedBulkTasks.delete(task.id);
        }
        updateBulkCount();
      };
    }

    return row;
  };

  // Render Active Tasks
  activeTasks.forEach(task => {
    container.appendChild(createTaskRow(task));
  });

  // Render Collapsible Completed Tasks Section
  if (completedSection && completedContainer) {
    if (completedTasks.length > 0) {
      completedSection.classList.remove('hidden');
      if (completedCountLabel) completedCountLabel.innerText = completedTasks.length;
      
      completedTasks.forEach(task => {
        completedContainer.appendChild(createTaskRow(task));
      });
      
      // Load collapse state
      const isCollapsed = localStorage.getItem('taskflow_completed_collapsed') === 'true';
      if (isCollapsed) {
        completedSection.classList.add('collapsed');
      } else {
        completedSection.classList.remove('collapsed');
      }
    } else {
      completedSection.classList.add('hidden');
    }
  }

  // Setup SortableJS for Drag and Drop list ordering
  if (sortableList) sortableList.destroy();
  if (!isBulkMode) {
    sortableList = new Sortable(container, {
      handle: '.drag-handle',
      animation: 180,
      ghostClass: 'sortable-ghost',
      onEnd: async () => {
        const orderedIds = Array.from(container.children).map(row => row.dataset.id);
        const tasksCopy = [...currentTasks];
        const newOrderedTasks = [];

        // Build new sorted list based on DOM order
        orderedIds.forEach((id, idx) => {
          const t = tasksCopy.find(item => item.id === id);
          if (t) {
            t.sortIndex = idx;
            newOrderedTasks.push(t);
          }
        });

        // Save back to db
        await db.updateTasksOrder(null, newOrderedTasks);
      }
    });
  }
}

// Renders Box Grid View
function renderBoxView(tasks) {
  const container = document.getElementById('box-grid-container');
  if (!container) return;
  container.innerHTML = '';

  tasks.forEach(task => {
    const card = document.createElement('div');
    card.className = `box-card ${task.completed ? 'completed' : ''}`;
    card.dataset.id = task.id;
    
    // Set color variable for box-card styling instead of overriding background-color directly
    card.style.setProperty('--card-accent-color', task.color || 'var(--box-red)');

    const displayTime = task.dueDate 
      ? `⏰ ${formatShortDate(task.dueDate)}` + (task.dueTime ? ` @ ${formatTimeAMPM(task.dueTime)}` : '')
      : 'No time set';

    card.innerHTML = `
      <div class="box-card-top">
        <span class="box-card-emoji">${task.emoji || '📋'}</span>
        <h4 class="box-card-title">${escapeHtml(task.title)}</h4>
      </div>
      <div class="box-card-bottom">
        <span class="box-card-time">${displayTime}</span>
        ${task.starred ? '<span class="box-card-starred">★</span>' : ''}
      </div>
    `;

    // Tapping box card opens edit modal
    card.onclick = () => {
      openTaskModal(task);
    };

    container.appendChild(card);
  });

  // Setup SortableJS for Drag and Drop box ordering
  if (sortableBox) sortableBox.destroy();
  sortableBox = new Sortable(container, {
    animation: 200,
    ghostClass: 'sortable-ghost',
    onEnd: async () => {
      const orderedIds = Array.from(container.children).map(card => card.dataset.id);
      const tasksCopy = [...currentTasks];
      const newOrderedTasks = [];

      orderedIds.forEach((id, idx) => {
        const t = tasksCopy.find(item => item.id === id);
        if (t) {
          t.sortIndex = idx;
          newOrderedTasks.push(t);
        }
      });

      await db.updateTasksOrder(null, newOrderedTasks);
    }
  });
}

// Mobile swipe-to-complete gesture implementation
function setupSwipeGesture(row, task) {
  let startX = 0;
  let currentX = 0;
  let isSwiping = false;

  row.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
    isSwiping = true;
    row.style.transition = 'none';
  }, { passive: true });

  row.addEventListener('touchmove', (e) => {
    if (!isSwiping) return;
    currentX = e.touches[0].clientX;
    const diffX = currentX - startX;

    // Only allow swipe to the right
    if (diffX > 0 && diffX < 180) {
      row.style.transform = `translateX(${diffX}px)`;
      
      // visual cues
      if (diffX > 80) {
        row.style.boxShadow = '0 0 15px rgba(39, 174, 96, 0.4)';
      } else {
        row.style.boxShadow = 'var(--shadow)';
      }
    }
  }, { passive: true });

  row.addEventListener('touchend', (e) => {
    if (!isSwiping) return;
    isSwiping = false;
    row.style.transition = 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)';
    
    const diffX = currentX - startX;
    if (diffX > 110) {
      // Swiped far enough - trigger complete animation and write to db
      row.style.transform = 'translateX(100%)';
      row.style.opacity = '0';
      setTimeout(() => {
        db.updateTask(null, task.id, { completed: !task.completed });
      }, 250);
    } else {
      // Snap back
      row.style.transform = 'translateX(0)';
      row.style.boxShadow = 'var(--shadow)';
    }
    startX = 0;
    currentX = 0;
  });
}

// Renders tag badges list in Sidebar
function renderTagsSidebar(tasks) {
  const container = document.getElementById('tags-filter-list');
  if (!container) return;
  container.innerHTML = '';

  // Get unique tags (excluding empty)
  const tags = [...new Set(tasks.map(t => t.tag).filter(Boolean))];

  tags.forEach(tag => {
    const badge = document.createElement('button');
    badge.className = `tag-badge ${currentFilterType === 'tag' && currentFilterVal === tag ? 'active' : ''}`;
    badge.dataset.tag = tag;
    badge.innerHTML = `🏷️ ${escapeHtml(tag)}`;
    
    badge.onclick = () => {
      // Toggle tag selection
      if (currentFilterType === 'tag' && currentFilterVal === tag) {
        setMainFilter('all');
      } else {
        setTagFilter(tag);
      }
    };
    
    container.appendChild(badge);
  });
}

// Updates count badges in Sidebar
function updateFilterCounts(tasks) {
  const activeTasks = tasks.filter(t => !t.completed);
  const todayStr = calendar.formatDateString(new Date());

  const allCount = activeTasks.length;
  const todayCount = activeTasks.filter(t => t.dueDate === todayStr).length;
  const upcomingCount = activeTasks.filter(t => t.dueDate && t.dueDate > todayStr).length;
  const starredCount = activeTasks.filter(t => t.starred).length;

  const highCount = activeTasks.filter(t => t.priority === 'high').length;
  const mediumCount = activeTasks.filter(t => t.priority === 'medium').length;
  const lowCount = activeTasks.filter(t => t.priority === 'low').length;

  document.getElementById('count-all').innerText = allCount;
  document.getElementById('count-today').innerText = todayCount;
  document.getElementById('count-upcoming').innerText = upcomingCount;
  document.getElementById('count-starred').innerText = starredCount;
  document.getElementById('count-high').innerText = highCount;
  document.getElementById('count-medium').innerText = mediumCount;
  document.getElementById('count-low').innerText = lowCount;
}

// Updates Overdue count in Header
function updateOverdueBadge(tasks) {
  const badge = document.getElementById('overdue-badge');
  if (!badge) return;

  const todayStr = calendar.formatDateString(new Date());
  const overdueCount = tasks.filter(t => {
    if (t.completed || !t.dueDate) return false;
    return t.dueDate < todayStr || (t.dueDate === todayStr && t.dueTime && isTimePast(t.dueTime));
  }).length;

  if (overdueCount > 0) {
    badge.innerText = `${overdueCount} Overdue`;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// --- EVENT HANDLERS / WORKFLOWS ---
function setupUIEventListeners() {
  // Theme manual toggling
  const themeBtn = document.getElementById('toggle-theme');
  if (themeBtn) {
    themeBtn.onclick = () => {
      const body = document.body;
      const currentUserId = db.getUser()?.uid;

      const nextTheme = body.classList.contains('theme-dark') ? 'light' : 'dark';

      applyTheme(nextTheme, true);
      db.saveSettings(currentUserId, { theme: nextTheme });
    };
  }

  // View Mode toggling
  const viewListBtn = document.getElementById('toggle-view-list');
  const viewBoxBtn = document.getElementById('toggle-view-box');

  if (viewListBtn && viewBoxBtn) {
    viewListBtn.onclick = () => toggleViewMode('list', true);
    viewBoxBtn.onclick = () => toggleViewMode('box', true);
  }

  // Search input change
  const searchInput = document.getElementById('search-input');
  const clearSearch = document.getElementById('clear-search');
  
  if (searchInput) {
    searchInput.oninput = (e) => {
      searchQuery = e.target.value;
      if (searchQuery.trim()) {
        clearSearch?.classList.remove('hidden');
      } else {
        clearSearch?.classList.add('hidden');
      }
      renderApp();
    };
  }

  if (clearSearch) {
    clearSearch.onclick = () => {
      searchInput.value = '';
      searchQuery = '';
      clearSearch.classList.add('hidden');
      renderApp();
    };
  }

  // Sidebar Filter items click
  document.querySelectorAll('.filter-item').forEach(item => {
    item.onclick = () => {
      document.querySelectorAll('.filter-item').forEach(el => el.classList.remove('active'));
      item.classList.add('active');

      const filter = item.dataset.filter;
      const filterType = item.dataset.filterType;
      const filterVal = item.dataset.filterVal;

      selectedCalendarDate = ''; // Reset calendar selection when sidebar is clicked

      if (filter) {
        setMainFilter(filter);
      } else if (filterType === 'priority') {
        setPriorityFilter(filterVal);
      }
    };
  });

  // Collapsible completed section toggle
  const toggleCompletedBtn = document.getElementById('toggle-completed-btn');
  const completedSection = document.getElementById('completed-section');
  if (toggleCompletedBtn && completedSection) {
    toggleCompletedBtn.onclick = () => {
      const isCollapsed = completedSection.classList.toggle('collapsed');
      localStorage.setItem('taskflow_completed_collapsed', isCollapsed.toString());
    };
  }

  // Quick Add task input at bottom
  const quickAddInput = document.getElementById('quick-add-input');
  const quickAddPlus = document.querySelector('.quick-add-plus');
  const quickAddMic = document.getElementById('quick-add-mic');

  if (quickAddInput) {
    quickAddInput.onkeydown = async (e) => {
      if (e.key === 'Enter') {
        const title = quickAddInput.value.trim();
        if (title) {
          const user = db.getUser();
          await db.addTask(user.uid, { title });
          quickAddInput.value = '';
          showToast('Task added');
        }
      }
    };
  }
  if (quickAddPlus && quickAddInput) {
    quickAddPlus.onclick = () => {
      quickAddInput.focus();
    };
  }

  // Voice Quick Add using Web Speech API (SpeechRecognition)
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    if (quickAddMic) quickAddMic.style.display = 'none';
  } else if (quickAddMic && quickAddInput) {
    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.lang = 'en-US';
    recognition.interimResults = false;

    let isListening = false;

    quickAddMic.onclick = () => {
      if (isListening) {
        recognition.stop();
      } else {
        try {
          recognition.start();
        } catch (err) {
          console.error('Speech recognition failed to start:', err);
        }
      }
    };

    recognition.onstart = () => {
      isListening = true;
      quickAddMic.classList.add('listening');
      quickAddInput.placeholder = 'Listening for task...';
      quickAddInput.focus();
    };

    recognition.onend = () => {
      isListening = false;
      quickAddMic.classList.remove('listening');
      quickAddInput.placeholder = 'Add a task';
    };

    recognition.onresult = async (event) => {
      const transcript = event.results[0][0].transcript;
      if (transcript.trim()) {
        const parsed = parseVoiceInput(transcript);
        const user = db.getUser();
        await db.addTask(user.uid, parsed);
        
        let toastMsg = `Voice Task: "${parsed.title}"`;
        if (parsed.dueDate) toastMsg += ` for ${formatShortDate(parsed.dueDate)}`;
        if (parsed.priority !== 'medium') toastMsg += ` (${parsed.priority})`;
        
        showToast(toastMsg);
      }
    };

    recognition.onerror = (e) => {
      console.warn('Speech Recognition error:', e.error);
      showToast('Voice entry failed: ' + e.error);
    };
  }

  // Modal Open FAB click
  const fab = document.getElementById('add-task-fab');
  if (fab) {
    fab.onclick = () => {
      const listModeActive = document.getElementById('toggle-view-list').classList.contains('active');
      if (listModeActive && quickAddInput) {
        quickAddInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        quickAddInput.focus();
      } else {
        openTaskModal();
      }
    };
  }

  // Modal Close click
  const closeModalBtn = document.getElementById('close-modal-btn');
  const taskModal = document.getElementById('task-modal');
  if (closeModalBtn && taskModal) {
    closeModalBtn.onclick = () => taskModal.classList.add('hidden');
  }

  // Task Form Submit (Create or Update)
  const taskForm = document.getElementById('task-form');
  if (taskForm) {
    taskForm.onsubmit = async (e) => {
      e.preventDefault();
      
      const taskId = document.getElementById('task-id-field').value;
      const title = document.getElementById('task-title-input').value;
      const dueDate = document.getElementById('task-date-input').value;
      const dueTime = document.getElementById('task-time-input').value;
      const reminderSet = document.getElementById('task-reminder-checkbox').checked;
      const priority = document.getElementById('task-priority-select').value;
      const tag = document.getElementById('task-tag-input').value;
      const emoji = document.getElementById('task-emoji-input').value || '📋';
      const color = document.getElementById('task-color-input').value;

      // Ask for notification permission if reminder selected
      if (reminderSet) {
        await notifications.requestPermission();
      }

      const taskData = {
        title, dueDate, dueTime, reminderSet, priority, tag, emoji, color
      };

      const user = db.getUser();
      if (taskId) {
        // Edit Mode
        await db.updateTask(user.uid, taskId, taskData);
        showToast('Task updated successfully');
      } else {
        // Create Mode
        await db.addTask(user.uid, taskData);
        showToast('Task created successfully');
      }

      taskModal.classList.add('hidden');
    };
  }

  // Task Delete inside modal
  const deleteBtn = document.getElementById('btn-delete-task');
  if (deleteBtn) {
    deleteBtn.onclick = async () => {
      const taskId = document.getElementById('task-id-field').value;
      if (!taskId) return;

      const user = db.getUser();
      // Store backup for Undo action
      const deletedTask = await db.deleteTask(user.uid, taskId);
      taskModal.classList.add('hidden');
      
      // Setup undo backup
      deleteBackupTask = deletedTask;
      if (deleteBackupTimeout) clearTimeout(deleteBackupTimeout);
      
      showToast('Task deleted', 'Undo', async () => {
        if (deleteBackupTask) {
          await db.addTask(user.uid, deleteBackupTask);
          deleteBackupTask = null;
          showToast('Task restored');
        }
      });

      // Clear backup after 6 seconds
      deleteBackupTimeout = setTimeout(() => {
        deleteBackupTask = null;
      }, 6000);
    };
  }

  // Color Swatch buttons selection
  const swatches = document.querySelectorAll('.swatch-btn');
  const colorInput = document.getElementById('task-color-input');
  swatches.forEach(btn => {
    btn.onclick = () => {
      swatches.forEach(s => s.classList.remove('active'));
      btn.classList.add('active');
      if (colorInput) colorInput.value = btn.dataset.color;
    };
  });

  // TTS Settings Drawer toggling
  const openTTSBtn = document.getElementById('open-tts-settings');
  const closeTTSBtn = document.getElementById('close-tts-settings');
  const ttsDrawer = document.getElementById('tts-settings-drawer');

  if (openTTSBtn && ttsDrawer) {
    openTTSBtn.onclick = () => {
      populateVoicesList();
      ttsDrawer.classList.remove('hidden');
    };
  }

  if (closeTTSBtn && ttsDrawer) {
    closeTTSBtn.onclick = () => ttsDrawer.classList.add('hidden');
  }

  // TTS Options inputs change
  const voiceSelect = document.getElementById('tts-voice-select');
  const rateSlider = document.getElementById('tts-rate-slider');
  const pitchSlider = document.getElementById('tts-pitch-slider');
  const rateVal = document.getElementById('rate-value');
  const pitchVal = document.getElementById('pitch-value');

  if (voiceSelect) {
    voiceSelect.onchange = () => {
      tts.updateSettings({ voiceName: voiceSelect.value });
    };
  }

  if (rateSlider) {
    rateSlider.oninput = (e) => {
      const val = parseFloat(e.target.value).toFixed(1);
      if (rateVal) rateVal.innerText = `${val}x`;
      tts.updateSettings({ rate: val });
    };
  }

  if (pitchSlider) {
    pitchSlider.oninput = (e) => {
      const val = parseFloat(e.target.value).toFixed(1);
      if (pitchVal) pitchVal.innerText = val;
      tts.updateSettings({ pitch: val });
    };
  }

  // Test Speech click
  const testSpeechBtn = document.getElementById('btn-test-speech');
  if (testSpeechBtn) {
    testSpeechBtn.onclick = () => {
      tts.speak('TaskFlow voice assistant is ready.');
    };
  }

  // TTS "Read All" player buttons interaction
  const ttsPlayPause = document.getElementById('btn-tts-play-pause');
  const ttsPrev = document.getElementById('btn-tts-prev');
  const ttsNext = document.getElementById('btn-tts-next');
  const ttsStop = document.getElementById('btn-tts-stop');
  const ttsPanel = document.getElementById('tts-player-panel');

  if (ttsPlayPause) {
    ttsPlayPause.onclick = () => {
      if (tts.isQueueActive()) {
        tts.stop();
      } else {
        // Read active (non-completed) tasks
        const activeList = currentTasks.filter(t => !t.completed);
        if (activeList.length === 0) {
          showToast('No active tasks to read!');
          return;
        }

        // Expand panel
        ttsPanel?.classList.remove('collapsed');
        ttsPanel?.querySelector('.player-info')?.classList.remove('hidden');

        // Play queue
        tts.speakAll(
          activeList, 
          // onProgress
          (idx, total, currentTask) => {
            const txt = ttsPanel.querySelector('.player-text');
            const fill = document.getElementById('tts-progress-fill');
            const count = document.getElementById('player-progress-text');
            
            if (txt) txt.innerText = currentTask.title;
            if (fill) fill.style.width = `${((idx + 1) / total) * 100}%`;
            if (count) count.innerText = `${idx + 1}/${total}`;
            
            // Highlight row locally in DOM
            document.querySelectorAll('.task-item').forEach(item => {
              if (item.dataset.id === currentTask.id) {
                item.style.backgroundColor = 'var(--active-item-bg)';
              } else {
                item.style.backgroundColor = '';
              }
            });
          },
          // onComplete
          () => {
            showToast('Finished reading tasks');
            resetTTSPanel();
          }
        );
      }
    };
  }

  if (ttsStop) {
    ttsStop.onclick = () => {
      tts.stop();
      resetTTSPanel();
    };
  }

  // Auth User profile menu clicks
  const avatarBtn = document.getElementById('auth-avatar-btn');
  const authDropdown = document.getElementById('auth-dropdown');
  
  if (avatarBtn) {
    avatarBtn.onclick = (e) => {
      e.stopPropagation();
      authDropdown?.classList.toggle('hidden');
    };
  }

  document.addEventListener('click', () => {
    authDropdown?.classList.add('hidden');
  });

  const googleBtn = document.getElementById('btn-login-google');
  if (googleBtn) {
    googleBtn.onclick = async () => {
      showToast('Signing in...');
      await db.signInWithGoogle();
      showToast('Signed in as Google account!');
    };
  }

  const signoutBtn = document.getElementById('btn-signout');
  if (signoutBtn) {
    signoutBtn.onclick = async () => {
      showToast('Signing out...');
      await db.signOut();
      showToast('Signed out successfully.');
    };
  }

  // --- Task Details Panel Inline Auto-save Events ---
  const saveDetailChange = async (updates) => {
    if (!selectedTaskId) return;
    const user = db.getUser();
    
    // Optimistic local state update for instant UI feedback
    const localTask = currentTasks.find(t => t.id === selectedTaskId);
    if (localTask) {
      Object.assign(localTask, updates);
      renderApp();
    }
    
    await db.updateTask(user.uid, selectedTaskId, updates);
  };

  const detailsNameInput = document.getElementById('details-name-input');
  if (detailsNameInput) {
    detailsNameInput.onchange = () => {
      saveDetailChange({ title: detailsNameInput.value });
    };
  }

  const detailsEmojiInput = document.getElementById('details-emoji-input');
  if (detailsEmojiInput) {
    detailsEmojiInput.onchange = () => {
      saveDetailChange({ emoji: detailsEmojiInput.value });
    };
  }

  const detailsColorInput = document.getElementById('details-color-input');
  if (detailsColorInput) {
    detailsColorInput.onchange = () => {
      saveDetailChange({ color: detailsColorInput.value });
    };
  }

  const detailsTagsInput = document.getElementById('details-tags-input');
  if (detailsTagsInput) {
    detailsTagsInput.onchange = () => {
      saveDetailChange({ tag: detailsTagsInput.value });
    };
  }

  const detailsDueDate = document.getElementById('details-due-date');
  if (detailsDueDate) {
    detailsDueDate.onchange = () => {
      saveDetailChange({ dueDate: detailsDueDate.value });
    };
  }

  const detailsDueTime = document.getElementById('details-due-time');
  if (detailsDueTime) {
    detailsDueTime.onchange = () => {
      saveDetailChange({ dueTime: detailsDueTime.value });
    };
  }

  const detailsReminderSelect = document.getElementById('details-reminder-select');
  if (detailsReminderSelect) {
    detailsReminderSelect.onchange = () => {
      saveDetailChange({ reminderSet: detailsReminderSelect.value === 'yes' });
    };
  }

  const detailsPrioritySelect = document.getElementById('details-priority-select');
  if (detailsPrioritySelect) {
    detailsPrioritySelect.onchange = () => {
      saveDetailChange({ priority: detailsPrioritySelect.value });
    };
  }

  // Custom event listener when voices load async
  window.addEventListener('tts-voices-changed', populateVoicesList);
}

// Apply Dark/Light theme class overrides
function applyTheme(theme, isManual = false) {
  const body = document.body;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  
  // Clean classes
  body.classList.remove('theme-light', 'theme-dark', 'theme-dark-manual', 'theme-light-manual');

  let resolvedTheme = theme;

  if (theme === 'dark') {
    body.classList.add('theme-dark');
    if (isManual) body.classList.add('theme-dark-manual');
  } else if (theme === 'light') {
    body.classList.add('theme-light');
    if (isManual) body.classList.add('theme-light-manual');
  } else {
    // System default
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    resolvedTheme = prefersDark ? 'dark' : 'light';
    body.classList.add(resolvedTheme === 'dark' ? 'theme-dark' : 'theme-light');
  }

  document.documentElement.style.colorScheme = resolvedTheme === 'dark' ? 'dark' : 'light';
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', resolvedTheme === 'dark' ? '#07080c' : '#f5f7fb');
  }
}

// Toggle View modes between minimal list (defaults dark) and boxes (defaults light)
function toggleViewMode(view, saveSetting = false) {
  const viewListBtn = document.getElementById('toggle-view-list');
  const viewBoxBtn = document.getElementById('toggle-view-box');
  const viewListContainer = document.getElementById('view-list');
  const viewBoxContainer = document.getElementById('view-box');
  const body = document.body;

  if (view === 'list') {
    viewListBtn?.classList.add('active');
    viewBoxBtn?.classList.remove('active');
    viewListContainer?.classList.remove('hidden');
    viewBoxContainer?.classList.add('hidden');
    
    body.classList.add('view-list-active');
    body.classList.remove('view-box-active');
  } else {
    viewListBtn?.classList.remove('active');
    viewBoxBtn?.classList.add('active');
    viewListContainer?.classList.add('hidden');
    viewBoxContainer?.classList.remove('hidden');

    body.classList.add('view-box-active');
    body.classList.remove('view-list-active');
  }

  if (saveSetting) {
    const user = db.getUser();
    db.saveSettings(user?.uid, { viewMode: view });
  }

  renderApp();
}

// Change Active Filters
function setMainFilter(filter) {
  currentFilter = filter;
  currentFilterType = 'main';
  currentFilterVal = '';
  
  // Update class highlight on nav
  document.querySelectorAll('.filter-item').forEach(el => {
    if (el.dataset.filter === filter && !el.dataset.filterType) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  renderApp();
}

function setPriorityFilter(priority) {
  currentFilter = '';
  currentFilterType = 'priority';
  currentFilterVal = priority;
  
  document.querySelectorAll('.filter-item').forEach(el => {
    if (el.dataset.filterType === 'priority' && el.dataset.filterVal === priority) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  renderApp();
}

function setTagFilter(tag) {
  currentFilter = '';
  currentFilterType = 'tag';
  currentFilterVal = tag;

  // Unhighlight sidebar navigations
  document.querySelectorAll('.filter-item').forEach(el => el.classList.remove('active'));
  renderApp();
}

function onCalendarDateSelected(dateStr) {
  selectedCalendarDate = dateStr;
  renderApp();
}

function syncDetailsPanel(task) {
  if (!task) return;
  selectedTaskId = task.id;

  const titleInput = document.getElementById('details-name-input');
  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = task.title || '';
  }

  const emojiInput = document.getElementById('details-emoji-input');
  if (emojiInput && document.activeElement !== emojiInput) {
    emojiInput.value = task.emoji || '';
  }

  const colorInput = document.getElementById('details-color-input');
  if (colorInput && document.activeElement !== colorInput) {
    colorInput.value = task.color || '#ff6b6b';
  }

  const tagsInput = document.getElementById('details-tags-input');
  if (tagsInput && document.activeElement !== tagsInput) {
    tagsInput.value = task.tag || '';
  }

  const dueDateInput = document.getElementById('details-due-date');
  if (dueDateInput && document.activeElement !== dueDateInput) {
    dueDateInput.value = task.dueDate || '';
  }

  const dueTimeInput = document.getElementById('details-due-time');
  if (dueTimeInput && document.activeElement !== dueTimeInput) {
    dueTimeInput.value = task.dueTime || '';
  }

  const reminderSelect = document.getElementById('details-reminder-select');
  if (reminderSelect && document.activeElement !== reminderSelect) {
    reminderSelect.value = task.reminderSet ? 'yes' : 'no';
  }

  const prioritySelect = document.getElementById('details-priority-select');
  if (prioritySelect && document.activeElement !== prioritySelect) {
    prioritySelect.value = task.priority || 'medium';
  }

  // Toggle complete button text and styling
  const completeBtn = document.getElementById('details-complete-btn');
  if (completeBtn) {
    if (task.completed) {
      completeBtn.innerText = '✓ Completed';
      completeBtn.classList.remove('btn-primary');
      completeBtn.classList.add('btn-success');
    } else {
      completeBtn.innerText = 'Mark Done';
      completeBtn.classList.remove('btn-success');
      completeBtn.classList.add('btn-primary');
    }
  }

  // Header and title display in sidebar
  const headerTitle = document.getElementById('details-title');
  if (headerTitle) {
    headerTitle.innerText = task.completed ? 'Completed Task' : 'Task Details';
  }

  // Apply line-through or complete status visual
  const detailsBody = document.querySelector('.task-details-panel .details-body');
  if (detailsBody) {
    detailsBody.classList.toggle('completed', !!task.completed);
  }
}

// Open Task Form Modal (blank for Create, populated for Edit)
function openTaskModal(task = null) {
  const modal = document.getElementById('task-modal');
  const modalTitle = document.getElementById('modal-title');
  const deleteBtn = document.getElementById('btn-delete-task');
  const form = document.getElementById('task-form');
  const detailsPanel = document.getElementById('task-details-panel');

  // Prepare suggested tags
  const tagsDatalist = document.getElementById('suggested-tags');
  if (tagsDatalist) {
    const existingTags = [...new Set(currentTasks.map(t => t.tag).filter(Boolean))];
    tagsDatalist.innerHTML = existingTags.map(tag => `<option value="${escapeHtml(tag)}">`).join('');
  }

  const isDesktop = window.innerWidth >= 1000;

  if (isDesktop && task) {
    // Show details sidebar on desktop for an existing task
    if (!detailsPanel) return;
    detailsPanel.classList.remove('hidden');

    syncDetailsPanel(task);

    // Wire action buttons
    const completeBtn = document.getElementById('details-complete-btn');
    const editBtn = document.getElementById('details-edit-btn');
    const deleteBtnPanel = document.getElementById('details-delete-btn');

    completeBtn.onclick = async () => {
      const user = db.getUser();
      const nextCompleted = !task.completed;
      task.completed = nextCompleted;
      syncDetailsPanel(task);
      await db.updateTask(user.uid, task.id, { completed: nextCompleted });
    };

    editBtn.onclick = () => {
      // Open the full modal for editing
      detailsPanel.classList.add('hidden');
      openTaskModal_Edit(task);
    };

    deleteBtnPanel.onclick = async () => {
      const user = db.getUser();
      selectedTaskId = null;
      await db.deleteTask(user.uid, task.id);
      document.getElementById('task-details-panel')?.classList.add('hidden');
      showToast('Task deleted');
    };

    // Close button wiring
    document.getElementById('close-details-btn').onclick = () => {
      detailsPanel.classList.add('hidden');
      selectedTaskId = null;
    };

    return;
  }

  // Fallback: open the modal (create or edit) for mobile and desktop create
  if (!modal || !form) return;

  // Reset form
  form.reset();

  if (task) {
    // Populate form fields for Edit mode
    modalTitle.innerText = 'Edit Task';
    deleteBtn?.classList.remove('hidden');

    document.getElementById('task-id-field').value = task.id;
    document.getElementById('task-title-input').value = task.title;
    document.getElementById('task-date-input').value = task.dueDate || '';
    document.getElementById('task-time-input').value = task.dueTime || '';
    document.getElementById('task-reminder-checkbox').checked = task.reminderSet || false;
    document.getElementById('task-priority-select').value = task.priority || 'medium';
    document.getElementById('task-tag-input').value = task.tag || '';
    document.getElementById('task-emoji-input').value = task.emoji || '';
    document.getElementById('task-color-input').value = task.color || '#ff6b6b';

    // Highlight active swatch in picker
    document.querySelectorAll('.swatch-btn').forEach(btn => {
      if (btn.dataset.color === task.color) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

  } else {
    // Blank create form
    modalTitle.innerText = 'New Task';
    deleteBtn?.classList.add('hidden');
    document.getElementById('task-id-field').value = '';

    // Autofill selected calendar date if available
    if (selectedCalendarDate) {
      document.getElementById('task-date-input').value = selectedCalendarDate;
    }

    // Default swatch highlight
    document.querySelectorAll('.swatch-btn').forEach(btn => {
      if (btn.dataset.color === '#ff6b6b') {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  }

  modal.classList.remove('hidden');
  document.getElementById('task-title-input').focus();
}

// Helper to open modal in edit mode from details panel
function openTaskModal_Edit(task) {
  const modal = document.getElementById('task-modal');
  const modalTitle = document.getElementById('modal-title');
  const deleteBtn = document.getElementById('btn-delete-task');
  const form = document.getElementById('task-form');
  if (!modal || !form) return;

  // Populate modal form explicitly (force modal)
  modalTitle.innerText = 'Edit Task';
  deleteBtn?.classList.remove('hidden');

  document.getElementById('task-id-field').value = task.id;
  document.getElementById('task-title-input').value = task.title;
  document.getElementById('task-date-input').value = task.dueDate || '';
  document.getElementById('task-time-input').value = task.dueTime || '';
  document.getElementById('task-reminder-checkbox').checked = task.reminderSet || false;
  document.getElementById('task-priority-select').value = task.priority || 'medium';
  document.getElementById('task-tag-input').value = task.tag || '';
  document.getElementById('task-emoji-input').value = task.emoji || '';
  document.getElementById('task-color-input').value = task.color || '#ff6b6b';

  document.querySelectorAll('.swatch-btn').forEach(btn => {
    if (btn.dataset.color === task.color) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  modal.classList.remove('hidden');
  document.getElementById('task-title-input').focus();
}

// Populate Text-to-Speech voices select control
function populateVoicesList() {
  const select = document.getElementById('tts-voice-select');
  if (!select) return;

  const voices = tts.getVoices();
  const currentSettings = tts.getSettings();

  select.innerHTML = voices.map(voice => {
    const isSelected = voice.name === currentSettings.voiceName ? 'selected' : '';
    return `<option value="${escapeHtml(voice.name)}" ${isSelected}>${escapeHtml(voice.name)} (${voice.lang})</option>`;
  }).join('');

  if (voices.length === 0) {
    select.innerHTML = '<option value="">No Speech Engine Detected</option>';
  }
}

// Reset TTS floating panel back to collapsed icon state
function resetTTSPanel() {
  const panel = document.getElementById('tts-player-panel');
  const info = panel?.querySelector('.player-info');
  
  panel?.classList.add('collapsed');
  info?.classList.add('hidden');
  document.querySelectorAll('.task-item').forEach(row => row.style.backgroundColor = '');
}

// Display customized alert toasts at bottom of page
function showToast(message, actionText = '', actionCallback = null) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `
    <span class="toast-message">${escapeHtml(message)}</span>
    ${actionText ? `<button class="toast-btn">${escapeHtml(actionText)}</button>` : ''}
  `;

  if (actionText && actionCallback) {
    const btn = toast.querySelector('.toast-btn');
    btn.onclick = () => {
      actionCallback();
      toast.remove();
    };
  }

  container.appendChild(toast);

  // Auto dismiss toast after 5s
  setTimeout(() => {
    if (toast.parentElement) {
      toast.remove();
    }
  }, 5000);
}

// --- BULK SELECTION MODES ---
// (Can trigger bulk mode by holding shifts, ctrl key combinations or swipe handles later)
window.addEventListener('keydown', (e) => {
  // Ctrl + Shift + B triggers bulk select mode
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyB') {
    isBulkMode = !isBulkMode;
    selectedBulkTasks.clear();
    
    const controls = document.getElementById('bulk-controls');
    if (isBulkMode) {
      controls?.classList.remove('hidden');
    } else {
      controls?.classList.add('hidden');
    }
    
    renderApp();
  }
});

// Setup click logic on bulk controls buttons
document.getElementById('btn-bulk-cancel')?.addEventListener('click', () => {
  isBulkMode = false;
  selectedBulkTasks.clear();
  document.getElementById('bulk-controls')?.classList.add('hidden');
  renderApp();
});

document.getElementById('btn-bulk-complete')?.addEventListener('click', async () => {
  const user = db.getUser();
  for (const id of selectedBulkTasks) {
    await db.updateTask(user.uid, id, { completed: true });
  }
  isBulkMode = false;
  selectedBulkTasks.clear();
  document.getElementById('bulk-controls')?.classList.add('hidden');
  showToast('Selected tasks marked completed');
  renderApp();
});

document.getElementById('btn-bulk-delete')?.addEventListener('click', async () => {
  const user = db.getUser();
  for (const id of selectedBulkTasks) {
    await db.deleteTask(user.uid, id);
  }
  isBulkMode = false;
  selectedBulkTasks.clear();
  document.getElementById('bulk-controls')?.classList.add('hidden');
  showToast('Selected tasks deleted');
  renderApp();
});

function updateBulkCount() {
  const label = document.getElementById('bulk-select-count');
  if (label) {
    label.innerText = `${selectedBulkTasks.size} Selected`;
  }
}

// --- HELPER UTILITIES ---
function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
}

function isTimePast(timeStr) {
  const now = new Date();
  const [h, m] = timeStr.split(':').map(Number);
  const currentH = now.getHours();
  const currentM = now.getMinutes();
  return currentH > h || (currentH === h && currentM > m);
}

function formatTimeAMPM(timeStr) {
  const [h, m] = timeStr.split(':');
  const hours = parseInt(h);
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  return `${displayHours}:${m} ${ampm}`;
}

function formatShortDate(dateStr) {
  const [, m, d] = dateStr.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[parseInt(m) - 1]} ${parseInt(d)}`;
}

// Returns short day name (e.g. Fri) for due badges
function formatShortDateWithDay(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return days[date.getDay()];
}

// Smart NLP Voice input parser
function parseVoiceInput(text) {
  let title = text;
  let dueDate = '';
  let priority = 'medium';
  let reminderSet = false;
  
  const lowerText = text.toLowerCase();
  const today = new Date();
  
  // 1. Parse Priority
  if (lowerText.includes('high priority') || lowerText.includes('priority high') || lowerText.includes('urgent')) {
    priority = 'high';
    title = title.replace(/(high priority|priority high|urgent)/gi, '');
  } else if (lowerText.includes('low priority') || lowerText.includes('priority low')) {
    priority = 'low';
    title = title.replace(/(low priority|priority low)/gi, '');
  } else if (lowerText.includes('medium priority') || lowerText.includes('priority medium')) {
    priority = 'medium';
    title = title.replace(/(medium priority|priority medium)/gi, '');
  }

  // 2. Parse Dates
  if (lowerText.includes('tomorrow')) {
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    dueDate = calendar.formatDateString(tomorrow);
    title = title.replace(/tomorrow/gi, '');
    reminderSet = true;
  } else if (lowerText.includes('today')) {
    dueDate = calendar.formatDateString(today);
    title = title.replace(/today/gi, '');
    reminderSet = true;
  } else if (lowerText.includes('next week')) {
    const nextWeek = new Date(today);
    nextWeek.setDate(today.getDate() + 7);
    dueDate = calendar.formatDateString(nextWeek);
    title = title.replace(/next week/gi, '');
    reminderSet = true;
  }

  // Clean trailing spaces and prepositions
  title = title.trim()
               .replace(/\b(at|on|for|with|in)\s*$/gi, '')
               .trim();

  // If title became empty, default back to original text
  if (!title) title = text;

  return { title, dueDate, priority, reminderSet };
}
