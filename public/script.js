const tabsBar = document.getElementById('tabs-bar');
const addressInput = document.getElementById('address-input');
const goBtn = document.getElementById('go-btn');
const iframeContainer = document.getElementById('iframe-container');
const errorPage = document.getElementById('error-page');
const errorMessage = document.getElementById('error-message');
const retryBtn = document.getElementById('retry-btn');
const loadingIndicator = document.getElementById('loading-indicator');
const securityIcon = document.getElementById('security-icon');
const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const reloadBtn = document.getElementById('reload-btn');
const homeBtn = document.getElementById('home-btn');
const newTabBtn = document.getElementById('new-tab-btn');

let tabs = [];
let activeTabId = null;
let sessionId = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
let currentIframe = null;
let navigationHistory = new Map();

function createTab(url = '') {
  const id = Date.now() + '_' + Math.random().toString(36).substr(2, 5);
  const tab = {
    id: id,
    url: url,
    title: url ? new URL(url).hostname : 'New Tab',
    favicon: '',
    history: { back: [], forward: [], current: url }
  };
  
  tabs.push(tab);
  navigationHistory.set(id, tab.history);
  renderTabs();
  switchTab(id);
  return tab;
}

function renderTabs() {
  tabsBar.innerHTML = '';
  tabs.forEach(tab => {
    const tabEl = document.createElement('div');
    tabEl.className = `tab ${tab.id === activeTabId ? 'active' : ''}`;
    tabEl.dataset.id = tab.id;
    tabEl.innerHTML = `
      <img class="tab-favicon" src="${tab.favicon || 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22><rect fill=%22%233d3d3d%22 width=%2216%22 height=%2216%22 rx=%222%22/></svg>'}" alt="">
      <span class="tab-title">${escapeHtml(tab.title)}</span>
      <span class="tab-close">×</span>
    `;
    tabEl.addEventListener('click', (e) => {
      if (!e.target.classList.contains('tab-close')) switchTab(tab.id);
    });
    tabEl.querySelector('.tab-close').addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });
    tabsBar.appendChild(tabEl);
  });
  updateNavButtons();
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function switchTab(id) {
  activeTabId = id;
  const tab = tabs.find(t => t.id === id);
  
  renderTabs();
  errorPage.classList.remove('visible');
  
  if (tab && tab.url) {
    addressInput.value = tab.url;
    securityIcon.textContent = tab.url.startsWith('https') ? '🔒' : '⚠️';
    loadInIframe(tab.url);
    updateNavButtons();
  } else {
    addressInput.value = '';
    securityIcon.textContent = '🔒';
    showEmptyState();
    currentIframe = null;
    updateNavButtons();
  }
}

function showEmptyState() {
  iframeContainer.innerHTML = `
    <div class="empty-state">
      <h1>Pixy</h1>
      <p class="tagline">No annoying ads ever.</p>
      <p>Enter a URL above to start browsing anonymously.</p>
    </div>`;
}

function loadInIframe(url) {
  console.log('[Pixy] Loading:', url);
  showLoading(true);
  errorPage.classList.remove('visible');
  
  if (currentIframe) {
    currentIframe.remove();
    currentIframe = null;
  }
  
  const proxyUrl = `/proxy?url=${encodeURIComponent(url)}&session=${sessionId}`;
  console.log('[Pixy] Proxy URL:', proxyUrl);
  
  const iframe = document.createElement('iframe');
  iframe.src = proxyUrl;
  iframe.sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock allow-downloads allow-modals allow-top-navigation-by-user-activation allow-popups-to-escape-sandbox';
  iframe.referrerPolicy = 'no-referrer-when-downgrade';
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = 'none';
  iframe.style.background = 'white';
  
  let loadTimeout = setTimeout(() => {
    console.log('[Pixy] Load timeout');
    showLoading(false);
    showError('Connection timed out. The site may be unreachable or blocking proxy access.');
  }, 30000);
  
  iframe.onload = () => {
    clearTimeout(loadTimeout);
    console.log('[Pixy] Iframe onload fired');
    iframe.classList.add('loaded');
    showLoading(false);
    currentIframe = iframe;
    
    const history = navigationHistory.get(activeTabId);
    if (history) {
      if (history.current && history.current !== url) {
        history.back.push(history.current);
      }
      history.current = url;
      history.forward = [];
    }
    updateNavButtons();
    
    // Request title/favicon from iframe
    setTimeout(() => {
      try {
        iframe.contentWindow?.postMessage({ type: 'getTitle' }, '*');
      } catch (e) {
        // Cross-origin, ignore
      }
    }, 500);
  };
  
  iframe.onerror = (err) => {
    clearTimeout(loadTimeout);
    console.error('[Pixy] Iframe error:', err);
    showLoading(false);
    showError('Failed to load page. The site may be blocking proxy access.');
  };
  
  // Also listen for error events on the iframe
  iframe.addEventListener('error', (e) => {
    clearTimeout(loadTimeout);
    console.error('[Pixy] Iframe error event:', e);
    showLoading(false);
    showError('Failed to load page. The site may be blocking proxy access.');
  });
  
  iframeContainer.appendChild(iframe);
}

function showLoading(show) {
  loadingIndicator.classList.toggle('active', show);
  goBtn.textContent = show ? '✕' : 'Go';
  goBtn.onclick = show ? stopLoading : handleGo;
}

function stopLoading() {
  if (currentIframe) {
    currentIframe.src = 'about:blank';
  }
  showLoading(false);
  errorPage.classList.remove('visible');
}

function showError(message) {
  console.log('[Pixy] Showing error:', message);
  errorMessage.textContent = message;
  errorPage.classList.add('visible');
  const iframe = iframeContainer.querySelector('iframe');
  if (iframe) iframe.classList.remove('loaded');
}

function closeTab(id) {
  const index = tabs.findIndex(t => t.id === id);
  if (index === -1) return;
  
  tabs.splice(index, 1);
  navigationHistory.delete(id);
  
  if (activeTabId === id) {
    if (tabs.length > 0) {
      const newIndex = Math.min(index, tabs.length - 1);
      switchTab(tabs[newIndex].id);
    } else {
      activeTabId = null;
      switchTab(null);
    }
  } else {
    renderTabs();
  }
}

function handleGo() {
  let url = addressInput.value.trim();
  if (!url) return;
  
  console.log('[Pixy] Navigating to:', url);
  
  // Handle search queries using Nurallm
  if (!url.includes('.') && !url.includes(':') && url.includes(' ')) {
    url = `https://www.nurallm.com/search?q=${encodeURIComponent(url)}`;
  } else if (!url.startsWith('http')) {
    url = 'https://' + url;
  }

  const activeTab = tabs.find(t => t.id === activeTabId);
  if (activeTab) {
    activeTab.url = url;
    activeTab.title = new URL(url).hostname;
  }
  
  switchTab(activeTabId);
}

function goBack() {
  const history = navigationHistory.get(activeTabId);
  if (history && history.back.length > 0) {
    const current = history.current;
    const prev = history.back.pop();
    history.forward.unshift(current);
    history.current = prev;
    
    const tab = tabs.find(t => t.id === activeTabId);
    if (tab) {
      tab.url = prev;
      addressInput.value = prev;
      loadInIframe(prev);
    }
    updateNavButtons();
  }
}

function goForward() {
  const history = navigationHistory.get(activeTabId);
  if (history && history.forward.length > 0) {
    const current = history.current;
    const next = history.forward.shift();
    history.back.push(current);
    history.current = next;
    
    const tab = tabs.find(t => t.id === activeTabId);
    if (tab) {
      tab.url = next;
      addressInput.value = next;
      loadInIframe(next);
    }
    updateNavButtons();
  }
}

function reload() {
  const tab = tabs.find(t => t.id === activeTabId);
  if (tab && tab.url) {
    loadInIframe(tab.url);
  }
}

function goHome() {
  createTab('https://www.google.com');
}

function updateNavButtons() {
  const history = navigationHistory.get(activeTabId);
  backBtn.disabled = !history || history.back.length === 0;
  forwardBtn.disabled = !history || history.forward.length === 0;
  reloadBtn.disabled = !activeTabId;
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  
  const data = event.data;
  if (!data || !data.type) return;
  
  const activeTab = tabs.find(t => t.id === activeTabId);
  if (!activeTab) return;
  
  switch (data.type) {
    case 'navigate':
      if (data.url) {
        activeTab.url = data.url;
        try {
          activeTab.title = new URL(data.url).hostname;
        } catch {}
        addressInput.value = data.url;
        securityIcon.textContent = data.url.startsWith('https') ? '🔒' : '⚠️';
        loadInIframe(data.url);
      }
      break;
      
    case 'title':
      if (data.title) {
        activeTab.title = data.title;
        const tabEl = tabsBar.querySelector(`[data-id="${activeTabId}"] .tab-title`);
        if (tabEl) tabEl.textContent = data.title;
      }
      break;
      
    case 'favicon':
      if (data.href) {
        activeTab.favicon = data.href;
        const faviconEl = tabsBar.querySelector(`[data-id="${activeTabId}"] .tab-favicon`);
        if (faviconEl) faviconEl.src = data.href;
      }
      break;
  }
});

goBtn.addEventListener('click', () => goBtn.onclick?.());
addressInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') handleGo();
});

backBtn.addEventListener('click', goBack);
forwardBtn.addEventListener('click', goForward);
reloadBtn.addEventListener('click', reload);
homeBtn.addEventListener('click', goHome);
newTabBtn.addEventListener('click', () => createTab());

retryBtn.addEventListener('click', () => {
  const tab = tabs.find(t => t.id === activeTabId);
  if (tab && tab.url) loadInIframe(tab.url);
});

goBtn.onclick = handleGo;
createTab();

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && currentIframe) {
    currentIframe.contentWindow?.postMessage({ type: 'getTitle' }, '*');
  }
});
