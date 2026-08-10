let reminders = [];
let dailyLog = { date: '', taken: [], snoozeUntil: {} };
let activeAlertId = null;
let speakInterval = null;
let audioCtx = null;
let beepInterval = null;

const THEME_PRESETS = ['#007AFF','#30B0C7','#34C759','#FF9500','#FF3B30','#AF52DE','#FF2D55','#5856D6'];
let themeColor = '#007AFF';
let selectedVoiceName = null;

let currentUid = null;
let dataUnsubs = [];
let logUnsub = null;
let logDate = null;

// Offline cache so the app keeps working through network drops;
// must be enabled before any other Firestore call.
if (window.firebaseReady) {
  firebase.firestore().enablePersistence({ synchronizeTabs: true }).catch(() => {});
}

function userRef(){
  return firebase.firestore().collection('users').doc(currentUid);
}

// ---------- Auth gate ----------

function showGatePanel(which){
  document.getElementById('gate-error').textContent = '';
  document.getElementById('gate-login').style.display = which === 'login' ? 'block' : 'none';
  document.getElementById('gate-signup').style.display = which === 'signup' ? 'block' : 'none';
}

async function gateSignup(){
  const email = document.getElementById('gate-signup-email').value.trim();
  const password = document.getElementById('gate-signup-password').value;
  const err = document.getElementById('gate-error');
  if(!email || !password){ err.textContent = 'Enter an email and password.'; return; }
  try{
    await firebase.auth().createUserWithEmailAndPassword(email, password);
    document.getElementById('gate-signup-email').value = '';
    document.getElementById('gate-signup-password').value = '';
  }catch(e){
    err.textContent = e.message || 'Could not create account.';
  }
}

async function gateLogin(){
  const email = document.getElementById('gate-login-email').value.trim();
  const password = document.getElementById('gate-login-password').value;
  const err = document.getElementById('gate-error');
  if(!email || !password){ err.textContent = 'Enter your email and password.'; return; }
  try{
    await firebase.auth().signInWithEmailAndPassword(email, password);
    document.getElementById('gate-login-password').value = '';
  }catch(e){
    err.textContent = e.message || 'Could not log in.';
  }
}

async function gateForgot(){
  const email = document.getElementById('gate-login-email').value.trim();
  const err = document.getElementById('gate-error');
  if(!email){ err.textContent = 'Enter your email above first.'; return; }
  try{
    await firebase.auth().sendPasswordResetEmail(email);
    err.textContent = 'Password reset email sent.';
  }catch(e){
    err.textContent = e.message || 'Could not send reset email.';
  }
}

async function logoutAccount(){
  try{ await firebase.auth().signOut(); }catch(e){}
}

function initAuth(){
  if(!window.firebaseReady){
    document.getElementById('gate-loading').textContent =
      'Firebase is not configured — see firebase-config.js.';
    return;
  }
  firebase.auth().onAuthStateChanged((user) => {
    document.getElementById('gate-loading').style.display = 'none';
    document.getElementById('gate-panels').style.display = 'block';
    if(user){
      currentUid = user.uid;
      document.body.classList.add('authed');
      document.getElementById('account-username-label').textContent = user.email;
      attachData();
    } else {
      currentUid = null;
      document.body.classList.remove('authed');
      detachData();
      resetLocalState();
      showGatePanel('login');
    }
  });
}

// ---------- Firestore data ----------

async function attachData(){
  detachData();
  const ref = userRef();
  await migrateLocalData(ref);

  dataUnsubs.push(ref.onSnapshot((doc) => {
    const d = doc.data() || {};
    themeColor = d.themeColor || '#007AFF';
    applyTheme(themeColor);
    renderSwatches();
    if(d.voiceName){
      selectedVoiceName = d.voiceName;
      const select = document.getElementById('input-voice');
      if(select && [...select.options].some(o => o.value === selectedVoiceName)){
        select.value = selectedVoiceName;
      }
    }
  }, (e) => console.warn('Settings listener error', e)));

  dataUnsubs.push(ref.collection('reminders').onSnapshot((snap) => {
    reminders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    reminders.sort((a,b) => a.time.localeCompare(b.time));
    renderReminders();
    renderNextDose();
  }, (e) => console.warn('Reminders listener error', e)));

  subscribeDailyLog();
}

function subscribeDailyLog(){
  if(logUnsub){ logUnsub(); logUnsub = null; }
  logDate = todayStr();
  logUnsub = userRef().collection('dailyLog').doc(logDate).onSnapshot((doc) => {
    const d = doc.data();
    dailyLog = d
      ? { date: logDate, taken: d.taken || [], snoozeUntil: d.snoozeUntil || {} }
      : { date: logDate, taken: [], snoozeUntil: {} };
    renderNextDose();
  }, (e) => console.warn('Daily log listener error', e));
}

function detachData(){
  dataUnsubs.forEach(u => u());
  dataUnsubs = [];
  if(logUnsub){ logUnsub(); logUnsub = null; }
}

function resetLocalState(){
  reminders = [];
  dailyLog = { date: todayStr(), taken: [], snoozeUntil: {} };
  themeColor = '#007AFF';
  applyTheme(themeColor);
  renderSwatches();
  renderReminders();
  renderNextDose();
}

// One-time move of pre-account localStorage data into this user's Firestore doc.
async function migrateLocalData(ref){
  try{
    const flag = 'remind_migrated_' + currentUid;
    if(localStorage.getItem(flag)) return;
    const localReminders = localStorage.getItem('remind_reminders');
    const localTheme = localStorage.getItem('remind_theme-color');
    const localVoice = localStorage.getItem('remind_voice-name');
    if(localReminders){
      const existing = await ref.collection('reminders').limit(1).get();
      if(existing.empty){
        const parsed = JSON.parse(localReminders);
        const batch = firebase.firestore().batch();
        parsed.forEach(r => {
          batch.set(ref.collection('reminders').doc(r.id || Date.now().toString() + Math.floor(Math.random()*1e6)), {
            type: r.type || 'medication',
            name: r.name || '',
            dosage: r.dosage || '',
            time: r.time || '08:00'
          });
        });
        await batch.commit();
      }
    }
    const doc = await ref.get();
    const settings = {};
    if(localTheme && (!doc.exists || doc.data().themeColor === undefined)) settings.themeColor = localTheme;
    if(localVoice && (!doc.exists || doc.data().voiceName === undefined)) settings.voiceName = localVoice;
    if(Object.keys(settings).length) await ref.set(settings, { merge: true });
    localStorage.setItem(flag, '1');
  }catch(e){
    console.warn('Local data migration skipped', e);
  }
}

async function saveDailyLog(){
  if(!currentUid) return;
  try{
    await userRef().collection('dailyLog').doc(dailyLog.date || todayStr()).set({
      taken: dailyLog.taken,
      snoozeUntil: dailyLog.snoozeUntil
    });
  }catch(e){ console.warn('Could not save daily log', e); }
}

async function saveVoicePref(){
  if(!currentUid || !selectedVoiceName) return;
  try{ await userRef().set({ voiceName: selectedVoiceName }, { merge: true }); }
  catch(e){ console.warn('Could not save voice', e); }
}

async function selectTheme(color){
  themeColor = color;
  applyTheme(color);
  renderSwatches();
  if(!currentUid) return;
  try{ await userRef().set({ themeColor: color }, { merge: true }); }
  catch(e){ console.warn('Could not save theme', e); }
}

// ---------- Reminder types ----------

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

// ---------- Voice ----------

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

// ---------- Theme ----------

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

// ---------- Reminders ----------

function todayStr(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

function switchView(view){
  document.getElementById('view-patient').classList.toggle('active', view==='patient');
  document.getElementById('view-caregiver').classList.toggle('active', view==='caregiver');
  document.getElementById('view-settings').classList.toggle('active', view==='settings');
  document.getElementById('tab-patient').classList.toggle('active', view==='patient');
  document.getElementById('tab-caregiver').classList.toggle('active', view==='caregiver');
  document.getElementById('tab-settings').classList.toggle('active', view==='settings');
}

async function addReminder(){
  const type = document.getElementById('input-type').value;
  const name = document.getElementById('input-name').value.trim();
  const dosage = document.getElementById('input-dosage').value.trim();
  const time = document.getElementById('input-time').value;
  if(!name || !time || !currentUid){ return; }
  try{
    await userRef().collection('reminders').doc(Date.now().toString()).set({
      type, name, dosage, time,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  }catch(e){ console.warn('Could not save reminder', e); return; }
  document.getElementById('input-name').value = '';
  document.getElementById('input-dosage').value = '';
  document.getElementById('input-time').value = '';
}

async function deleteReminder(id){
  if(!currentUid) return;
  try{ await userRef().collection('reminders').doc(id).delete(); }
  catch(e){ console.warn('Could not delete reminder', e); }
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
  if(currentUid && logDate && logDate !== todayStr()) subscribeDailyLog();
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

// Submit gate forms on Enter.
document.addEventListener('keydown', (e) => {
  if(e.key !== 'Enter') return;
  if(document.getElementById('gate-login').contains(document.activeElement)) gateLogin();
  else if(document.getElementById('gate-signup').contains(document.activeElement)) gateSignup();
});

applyTheme(themeColor);
renderSwatches();
resetLocalState();
initAuth();
tickClock();
setInterval(tickClock, 10000);

if('speechSynthesis' in window){
  populateVoices();
  speechSynthesis.onvoiceschanged = populateVoices;
}
