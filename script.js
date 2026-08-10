let reminders = [];
let dailyLog = { date: '', taken: [], snoozeUntil: {} };
let activeAlertId = null;
let speakInterval = null;
let audioCtx = null;
let beepInterval = null;

const THEME_PRESETS = ['#007AFF','#30B0C7','#34C759','#FF9500','#FF3B30','#AF52DE','#FF2D55','#5856D6'];
let themeColor = '#007AFF';
let account = null;
let loggedIn = false;

async function storageSet(key, value){
  try{
    if(window.firebaseReady && firebase.auth().currentUser){
      const uid = firebase.auth().currentUser.uid;
      await firebase.firestore().collection('users').doc(uid)
        .set({ [key]: value }, { merge: true });
    }
  }catch(e){ console.warn('Firestore save failed, using local storage', e); }
  try{
    if(window.storage && window.storage.set){
      await window.storage.set(key, value, false);
      return;
    }
  }catch(e){}
  try{ localStorage.setItem('remind_' + key, value); }catch(e){}
}

async function storageGet(key){
  try{
    if(window.firebaseReady && firebase.auth().currentUser){
      const uid = firebase.auth().currentUser.uid;
      const doc = await firebase.firestore().collection('users').doc(uid).get();
      if(doc.exists && doc.data()[key] !== undefined) return doc.data()[key];
    }
  }catch(e){ console.warn('Firestore read failed, using local storage', e); }
  try{
    if(window.storage && window.storage.get){
      const r = await window.storage.get(key, false);
      if(r) return r.value;
    }
  }catch(e){}
  try{ return localStorage.getItem('remind_' + key); }catch(e){ return null; }
}
let selectedVoiceName = null;

const TYPE_META = {
  medication: {
    label: 'Medication', nameLabel: 'Medication name', namePlaceholder: 'e.g. Donepezil',
    detailLabel: 'Dosage', detailPlaceholder: 'e.g. 1 tablet, 10mg', showDetail: true,
    eyebrow: 'Time for medication', speak: (n,d) => 'It is time to take your medication. ' + n + '. ' + (d || ''),
    color: 'var(--teal)'
  },
  food: {
    label: 'Food', nameLabel: 'Meal name', namePlaceholder: 'e.g. Breakfast',
    detailLabel: 'Details (optional)', detailPlaceholder: 'e.g. Toast and tea', showDetail: true,
    eyebrow: 'Time to eat', speak: (n,d) => 'It is time to eat. ' + n + '. ' + (d || ''),
    color: 'var(--sage)'
  },
  washroom: {
    label: 'Washroom', nameLabel: 'Reminder name', namePlaceholder: 'e.g. Washroom break',
    detailLabel: 'Details (optional)', detailPlaceholder: 'e.g. Remember to wash your hands', showDetail: true,
    eyebrow: 'Washroom break', speak: (n,d) => 'It is time for a washroom break. ' + (d || ''),
    color: 'var(--amber)'
  }
};

function updateFormLabels(){
  const type = document.getElementById('input-type').value;
  const meta = TYPE_META[type];
  document.getElementById('label-name').textContent = meta.nameLabel;
  document.getElementById('input-name').placeholder = meta.namePlaceholder;
  document.getElementById('label-dosage').textContent = meta.detailLabel;
  document.getElementById('input-dosage').placeholder = meta.detailPlaceholder;
}

function scoreVoice(v){
  let score = 0;
  const name = v.name.toLowerCase();
  if(v.localService) score += 2;
  if(v.lang.startsWith('en')) score += 3;
  if(/natural|neural|enhanced|premium/.test(name)) score += 5;
  if(/siri|samantha|karen|daniel|google us|google uk|aria|jenny|guy/.test(name)) score += 2;
  return score;
}

function populateVoices(){
  const select = document.getElementById('input-voice');
  const voices = speechSynthesis.getVoices();
  if(voices.length === 0) return;
  const sorted = [...voices].sort((a,b) => scoreVoice(b) - scoreVoice(a));
  select.innerHTML = sorted.map(v =>
    `<option value="${escapeHtml(v.name)}">${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`
  ).join('');
  if(selectedVoiceName && voices.some(v => v.name === selectedVoiceName)){
    select.value = selectedVoiceName;
  } else {
    selectedVoiceName = sorted[0].name;
    select.value = selectedVoiceName;
  }
  select.onchange = () => {
    selectedVoiceName = select.value;
    saveVoicePref();
  };
}

async function saveVoicePref(){
  await storageSet('voice-name', selectedVoiceName);
}

function applyTheme(color){
  document.documentElement.style.setProperty('--blue', color);
  const customInput = document.getElementById('input-custom-color');
  if(customInput) customInput.value = color;
}

function renderSwatches(){
  const row = document.getElementById('swatch-row');
  if(!row) return;
  row.innerHTML = THEME_PRESETS.map(c => `
    <button class="swatch${c.toLowerCase() === themeColor.toLowerCase() ? ' selected' : ''}"
      style="background:${c};" onclick="selectTheme('${c}')" aria-label="Theme color ${c}"></button>
  `).join('');
}

let showingLoginForm = false;

function showLoginForm(){
  showingLoginForm = true;
  renderAccountUI();
}

async function loadAccount(){
  if(!window.firebaseReady){
    loggedIn = false;
    renderAccountUI();
    return;
  }
  firebase.auth().onAuthStateChanged(async (user) => {
    if(user){
      account = { email: user.email };
      loggedIn = true;
      await loadData(); // reload reminders/theme/voice from this account's Firestore doc
    } else {
      account = null;
      loggedIn = false;
    }
    renderAccountUI();
  });
}

function renderAccountUI(){
  const noAccount = document.getElementById('account-none');
  const loginForm = document.getElementById('account-login');
  const loggedInView = document.getElementById('account-loggedin');
  if(!noAccount) return;
  const err = document.getElementById('account-error');

  if(!window.firebaseReady){
    err.textContent = 'Account login needs Firebase set up first — see firebase-config.js.';
    noAccount.style.display = 'none';
    loginForm.style.display = 'none';
    loggedInView.style.display = 'none';
    return;
  }

  err.textContent = '';
  if(loggedIn && account){
    noAccount.style.display = 'none';
    loginForm.style.display = 'none';
    loggedInView.style.display = 'block';
    document.getElementById('account-username-label').textContent = account.email;
  } else if(showingLoginForm){
    noAccount.style.display = 'none';
    loginForm.style.display = 'block';
    loggedInView.style.display = 'none';
  } else {
    noAccount.style.display = 'block';
    loginForm.style.display = 'none';
    loggedInView.style.display = 'none';
  }
}

async function createAccount(){
  const email = document.getElementById('new-email').value.trim();
  const password = document.getElementById('new-password').value;
  const err = document.getElementById('account-error');
  if(!email || !password){ err.textContent = 'Enter an email and password.'; return; }
  try{
    await firebase.auth().createUserWithEmailAndPassword(email, password);
    document.getElementById('new-email').value = '';
    document.getElementById('new-password').value = '';
  }catch(e){
    err.textContent = e.message || 'Could not create account.';
  }
}

async function loginAccount(){
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const err = document.getElementById('account-error');
  try{
    await firebase.auth().signInWithEmailAndPassword(email, password);
    document.getElementById('login-password').value = '';
    showingLoginForm = false;
  }catch(e){
    err.textContent = e.message || 'Could not log in.';
  }
}

async function logoutAccount(){
  try{ await firebase.auth().signOut(); }catch(e){}
  showingLoginForm = false;
}

async function forgotPassword(){
  const email = document.getElementById('login-email').value.trim();
  const err = document.getElementById('account-error');
  if(!email){ err.textContent = 'Enter your email above first.'; return; }
  try{
    await firebase.auth().sendPasswordResetEmail(email);
    err.textContent = 'Password reset email sent.';
  }catch(e){
    err.textContent = e.message || 'Could not send reset email.';
  }
}

async function selectTheme(color){
  themeColor = color;
  applyTheme(color);
  renderSwatches();
  await storageSet('theme-color', color);
}

function getSelectedVoice(){
  const voices = speechSynthesis.getVoices();
  return voices.find(v => v.name === selectedVoiceName) || null;
}

function previewVoice(){
  if(!('speechSynthesis' in window)) return;
  const utter = new SpeechSynthesisUtterance('Hello, this is how I will remind you to take your medication.');
  const voice = getSelectedVoice();
  if(voice) utter.voice = voice;
  utter.rate = 0.95;
  utter.pitch = 1.0;
  speechSynthesis.speak(utter);
}

function todayStr(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

async function loadData(){
  try{
    const r = await storageGet('reminders');
    reminders = r ? JSON.parse(r) : [];
  }catch(e){ reminders = []; }

  try{
    const l = await storageGet('daily-log');
    dailyLog = l ? JSON.parse(l) : { date: todayStr(), taken: [], snoozeUntil: {} };
  }catch(e){ dailyLog = { date: todayStr(), taken: [], snoozeUntil: {} }; }

  if(dailyLog.date !== todayStr()){
    dailyLog = { date: todayStr(), taken: [], snoozeUntil: {} };
    saveDailyLog();
  }

  try{
    selectedVoiceName = await storageGet('voice-name');
  }catch(e){ selectedVoiceName = null; }

  try{
    const t = await storageGet('theme-color');
    themeColor = t || '#007AFF';
  }catch(e){ themeColor = '#007AFF'; }
  applyTheme(themeColor);
  renderSwatches();

  renderReminders();
  renderNextDose();
}

async function saveReminders(){
  await storageSet('reminders', JSON.stringify(reminders));
}

async function saveDailyLog(){
  await storageSet('daily-log', JSON.stringify(dailyLog));
}

function switchView(view){
  document.getElementById('view-patient').classList.toggle('active', view==='patient');
  document.getElementById('view-caregiver').classList.toggle('active', view==='caregiver');
  document.getElementById('view-settings').classList.toggle('active', view==='settings');
  document.getElementById('tab-patient').classList.toggle('active', view==='patient');
  document.getElementById('tab-caregiver').classList.toggle('active', view==='caregiver');
  document.getElementById('tab-settings').classList.toggle('active', view==='settings');
}

function addReminder(){
  const type = document.getElementById('input-type').value;
  const name = document.getElementById('input-name').value.trim();
  const dosage = document.getElementById('input-dosage').value.trim();
  const time = document.getElementById('input-time').value;
  if(!name || !time){ return; }
  reminders.push({ id: Date.now().toString(), type, name, dosage, time });
  reminders.sort((a,b)=> a.time.localeCompare(b.time));
  saveReminders();
  document.getElementById('input-name').value = '';
  document.getElementById('input-dosage').value = '';
  document.getElementById('input-time').value = '';
  renderReminders();
  renderNextDose();
}

function deleteReminder(id){
  reminders = reminders.filter(r => r.id !== id);
  saveReminders();
  renderReminders();
  renderNextDose();
}

function renderReminders(){
  const list = document.getElementById('reminders-list');
  if(reminders.length === 0){
    list.innerHTML = '<div class="empty-list">No reminders yet. Add the first one above.</div>';
    return;
  }
  list.innerHTML = reminders.map(r => {
    const type = r.type || 'medication';
    const meta = TYPE_META[type];
    return `
    <div class="reminder-item">
      <div class="reminder-info">
        <div class="type-badge ${type}">${meta.label}</div>
        <div class="name">${escapeHtml(r.name)}</div>
        <div class="meta">${escapeHtml(r.dosage || '')} · ${formatTime(r.time)}</div>
      </div>
      <div class="reminder-actions">
        <button class="icon-btn delete" onclick="deleteReminder('${r.id}')" aria-label="Delete">&#10005;</button>
      </div>
    </div>
  `;}).join('');
}

function escapeHtml(s){
  return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

function formatTime(t){
  const [h,m] = t.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + String(m).padStart(2,'0') + ' ' + ampm;
}

function minutesSinceMidnight(t){
  const [h,m] = t.split(':').map(Number);
  return h*60 + m;
}

function getNextDose(){
  const now = new Date();
  const nowMin = now.getHours()*60 + now.getMinutes();
  const upcoming = reminders
    .filter(r => !dailyLog.taken.includes(r.id))
    .map(r => ({ ...r, mins: minutesSinceMidnight(r.time) }))
    .filter(r => r.mins >= nowMin)
    .sort((a,b) => a.mins - b.mins);
  if(upcoming.length > 0) return upcoming[0];

  const takenTodayIds = new Set(dailyLog.taken);
  const tomorrow = reminders
    .filter(r => !takenTodayIds.has(r.id) || reminders.length)
    .map(r => ({ ...r, mins: minutesSinceMidnight(r.time) }))
    .sort((a,b) => a.mins - b.mins);
  return tomorrow.length > 0 ? tomorrow[0] : null;
}

function renderNextDose(){
  const wrap = document.getElementById('next-dose-wrap');
  const next = getNextDose();
  if(!next){
    wrap.innerHTML = '<div class="empty-state">No reminders set up yet. Ask your family to add one in Family setup.</div>';
    updateRing(null);
    return;
  }
  const now = new Date();
  const nowMin = now.getHours()*60 + now.getMinutes();
  let diff = next.mins - nowMin;
  if(diff < 0) diff += 24*60;
  let whenText;
  if(diff === 0) whenText = 'Now';
  else if(diff < 60) whenText = 'In ' + diff + ' minutes';
  else whenText = 'At ' + formatTime(next.time);

  wrap.innerHTML = `
    <div class="next-dose-card" style="border-top:6px solid ${TYPE_META[next.type || 'medication'].color};">
      <div class="next-dose-label">Next: ${TYPE_META[next.type || 'medication'].label}</div>
      <div class="next-dose-name legible">${escapeHtml(next.name)}</div>
      <div class="next-dose-time">${escapeHtml(next.dosage || '')} · ${whenText}</div>
    </div>
  `;
  updateRing(diff, TYPE_META[next.type || 'medication'].color);
}

function updateRing(diffMinutes, color){
  const ring = document.getElementById('ring-progress');
  const strip = document.getElementById('color-strip');
  const circumference = 710;
  if(diffMinutes === null){
    ring.setAttribute('stroke-dashoffset', circumference);
    ring.style.stroke = 'var(--teal)';
    strip.style.background = 'var(--teal)';
    return;
  }
  const window_ = 60;
  const clamped = Math.max(0, Math.min(window_, diffMinutes));
  const fraction = 1 - (clamped / window_);
  const offset = circumference * (1 - fraction);
  const activeColor = diffMinutes <= 5 ? 'var(--coral)' : (color || 'var(--teal)');
  ring.setAttribute('stroke-dashoffset', offset);
  ring.style.stroke = activeColor;
  strip.style.background = activeColor;
}

function tickClock(){
  const now = new Date();
  let h = now.getHours();
  const m = now.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  document.getElementById('time-text').textContent = h12 + ':' + String(m).padStart(2,'0');
  document.getElementById('ampm-text').textContent = ampm;
  const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  document.getElementById('date-line').textContent = days[now.getDay()] + ', ' + months[now.getMonth()] + ' ' + now.getDate();
  renderNextDose();
  checkDue();
}

function checkDue(){
  if(activeAlertId) return;
  const now = new Date();
  const nowMin = now.getHours()*60 + now.getMinutes();
  const nowMs = now.getTime();

  for(const r of reminders){
    if(dailyLog.taken.includes(r.id)) continue;
    const snoozeUntil = dailyLog.snoozeUntil[r.id];
    if(snoozeUntil && nowMs < snoozeUntil) continue;
    const rMin = minutesSinceMidnight(r.time);
    if(rMin === nowMin || (snoozeUntil && nowMs >= snoozeUntil)){
      triggerAlert(r);
      break;
    }
  }
}

function triggerAlert(r){
  activeAlertId = r.id;
  const type = r.type || 'medication';
  const meta = TYPE_META[type];
  document.getElementById('alert-eyebrow').textContent = meta.eyebrow;
  document.getElementById('alert-name').textContent = r.name;
  document.getElementById('alert-dosage').textContent = r.dosage || '';
  document.getElementById('alert-overlay').classList.add('active');
  document.querySelector('.alert-card').style.borderTopColor = meta.color;
  speakReminder(r);
  startBeep();
}

function speakReminder(r){
  if(!('speechSynthesis' in window)) return;
  const meta = TYPE_META[r.type || 'medication'];
  const say = () => {
    const utter = new SpeechSynthesisUtterance(meta.speak(r.name, r.dosage));
    const voice = getSelectedVoice();
    if(voice) utter.voice = voice;
    utter.rate = 0.95;
    utter.pitch = 1.0;
    speechSynthesis.speak(utter);
  };
  say();
  speakInterval = setInterval(say, 18000);
}

function startBeep(){
  try{
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = 660;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
      gain.gain.linearRampToValueAtTime(0.15, audioCtx.currentTime + 0.05);
      gain.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    };
    beep();
    beepInterval = setInterval(beep, 2000);
  }catch(e){}
}

function stopAlertSounds(){
  if(speakInterval){ clearInterval(speakInterval); speakInterval = null; }
  if(beepInterval){ clearInterval(beepInterval); beepInterval = null; }
  if('speechSynthesis' in window) speechSynthesis.cancel();
}

function markTaken(){
  if(activeAlertId){
    dailyLog.taken.push(activeAlertId);
    delete dailyLog.snoozeUntil[activeAlertId];
    saveDailyLog();
  }
  closeAlert();
}

function snoozeReminder(){
  if(activeAlertId){
    dailyLog.snoozeUntil[activeAlertId] = Date.now() + 10*60*1000;
    saveDailyLog();
  }
  closeAlert();
}

function closeAlert(){
  document.getElementById('alert-overlay').classList.remove('active');
  activeAlertId = null;
  stopAlertSounds();
  renderNextDose();
}

function testAlert(){
  triggerAlert({ id: '__test__', type: 'medication', name: 'Test reminder', dosage: 'This is only a test' });
}

loadData();
loadAccount();
tickClock();
setInterval(tickClock, 10000);

if('speechSynthesis' in window){
  populateVoices();
  speechSynthesis.onvoiceschanged = populateVoices;
}
