// PWA Service Worker Registration & Installation Prompt Handler

let deferredPrompt = null;

export const pwa = {
  init: () => {
    // 1. Service Worker Registration
    if ('serviceWorker' in navigator) {
      if (import.meta.env.DEV || location.hostname === 'localhost') {
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          registrations.forEach((registration) => registration.unregister());
        });

        if (window.caches) {
          caches.keys().then((keys) => keys.forEach((key) => caches.delete(key)));
        }
        return;
      }

      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
          .then((reg) => {
            console.log('ServiceWorker registration successful with scope: ', reg.scope);
          })
          .catch((err) => {
            console.error('ServiceWorker registration failed: ', err);
          });
      });
    }

    // 2. Track Session Visits for Installation Prompt
    // Store visit in sessionStorage so it increments per session visit, not every page reload
    let visits = parseInt(localStorage.getItem('taskflow_visit_count') || '0');
    if (!sessionStorage.getItem('taskflow_session_tracked')) {
      visits++;
      localStorage.setItem('taskflow_visit_count', visits.toString());
      sessionStorage.setItem('taskflow_session_tracked', 'true');
    }

    // 3. Capture PWA beforeinstallprompt Event
    window.addEventListener('beforeinstallprompt', (e) => {
      // Prevent standard browser bar from displaying
      e.preventDefault();
      deferredPrompt = e;
      
      // If user has visited 3 or more times (separate sessions), trigger custom prompt
      if (visits >= 3) {
        setTimeout(() => {
          pwa.showInstallBanner();
        }, 3000); // Delay slightly after loading
      }
    });

    window.addEventListener('appinstalled', (evt) => {
      console.log('TaskFlow was installed successfully!');
      deferredPrompt = null;
    });

    // 4. Online/Offline Network Status Listeners
    window.addEventListener('online', pwa.updateOnlineStatus);
    window.addEventListener('offline', pwa.updateOnlineStatus);
    
    // Initial check
    pwa.updateOnlineStatus();
  },

  showInstallBanner: () => {
    // Only show if the prompt hasn't been handled yet
    if (!deferredPrompt) return;

    // Direct event dispatch to show standard toast
    const event = new CustomEvent('app-toast', { 
      detail: { 
        message: 'Install TaskFlow to your home screen for quick offline access!',
        actionText: 'Install',
        actionCallback: () => {
          deferredPrompt.prompt();
          deferredPrompt.userChoice.then((choiceResult) => {
            if (choiceResult.outcome === 'accepted') {
              console.log('PWA installation accepted.');
            }
            deferredPrompt = null;
          });
        }
      } 
    });
    window.dispatchEvent(event);
  },

  updateOnlineStatus: () => {
    const offlineBanner = document.getElementById('offline-banner');
    if (!offlineBanner) return;

    if (navigator.onLine) {
      offlineBanner.classList.add('hidden');
    } else {
      offlineBanner.classList.remove('hidden');
    }
  }
};
