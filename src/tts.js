// Text-to-Speech (TTS) Manager using the Web Speech API

let dbRef = null;
let currentUtterance = null;
let queue = [];
let queueIndex = 0;
let queueOnProgress = null;
let queueOnComplete = null;
let isQueueSpeaking = false;

// Default TTS options
let speechSettings = {
  voiceName: '',
  rate: 1.0,
  pitch: 1.0
};

export const tts = {
  init: (db) => {
    dbRef = db;
    
    // Load persisted settings
    const settings = dbRef.getSettings();
    speechSettings.voiceName = settings.ttsVoice || '';
    speechSettings.rate = settings.ttsRate || 1.0;
    speechSettings.pitch = settings.ttsPitch || 1.0;

    // Listen for voices changed (voices load asynchronously on some engines)
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => {
        // Triggers UI updates if needed
        window.dispatchEvent(new CustomEvent('tts-voices-changed'));
      };
    }
  },

  getVoices: () => {
    if (!('speechSynthesis' in window)) return [];
    return window.speechSynthesis.getVoices();
  },

  updateSettings: (updates) => {
    speechSettings = { ...speechSettings, ...updates };
    if (dbRef) {
      dbRef.saveSettings(null, {
        ttsVoice: speechSettings.voiceName,
        ttsRate: speechSettings.rate,
        ttsPitch: speechSettings.pitch
      });
    }
  },

  getSettings: () => speechSettings,

  stop: () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    isQueueSpeaking = false;
    queue = [];
    queueIndex = 0;
  },

  speak: (text, onStart = null, onEnd = null) => {
    if (!('speechSynthesis' in window)) {
      console.warn('Text-to-Speech not supported in this browser.');
      return;
    }

    // If currently speaking, stop first
    tts.stop();

    const utterance = new SpeechSynthesisUtterance(text);
    currentUtterance = utterance;

    // Apply voice settings
    const voices = tts.getVoices();
    const selectedVoice = voices.find(v => v.name === speechSettings.voiceName);
    if (selectedVoice) {
      utterance.voice = selectedVoice;
    }
    
    utterance.rate = parseFloat(speechSettings.rate) || 1.0;
    utterance.pitch = parseFloat(speechSettings.pitch) || 1.0;

    if (onStart) utterance.onstart = onStart;
    
    utterance.onend = (e) => {
      currentUtterance = null;
      if (onEnd) onEnd(e);
    };

    utterance.onerror = (e) => {
      console.error('SpeechSynthesis error:', e);
      currentUtterance = null;
      if (onEnd) onEnd(e);
    };

    window.speechSynthesis.speak(utterance);
  },

  // Sequential play for "Read All" feature
  speakAll: (tasks, onProgress = null, onComplete = null) => {
    if (tasks.length === 0) {
      if (onComplete) onComplete();
      return;
    }

    tts.stop();
    queue = tasks;
    queueIndex = 0;
    queueOnProgress = onProgress;
    queueOnComplete = onComplete;
    isQueueSpeaking = true;

    // Dispatch custom event to notify app that read all has started
    window.dispatchEvent(new CustomEvent('tts-queue-started', { 
      detail: { total: tasks.length } 
    }));

    tts.speakNextInQueue();
  },

  speakNextInQueue: () => {
    if (!isQueueSpeaking || queueIndex >= queue.length) {
      isQueueSpeaking = false;
      if (queueOnComplete) queueOnComplete();
      
      window.dispatchEvent(new CustomEvent('tts-queue-ended'));
      return;
    }

    const currentTask = queue[queueIndex];
    if (queueOnProgress) {
      queueOnProgress(queueIndex, queue.length, currentTask);
    }

    tts.speak(
      `Task ${queueIndex + 1}: ${currentTask.title}`,
      // onStart
      () => {
        window.dispatchEvent(new CustomEvent('tts-task-speaking', { 
          detail: { taskId: currentTask.id } 
        }));
      },
      // onEnd / Next
      () => {
        // Brief pause between tasks
        setTimeout(() => {
          if (isQueueSpeaking) {
            queueIndex++;
            tts.speakNextInQueue();
          }
        }, 600);
      }
    );
  },

  isSpeaking: () => {
    if (!('speechSynthesis' in window)) return false;
    return window.speechSynthesis.speaking;
  },

  isQueueActive: () => isQueueSpeaking
};
