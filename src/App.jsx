import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Telescope, ScanEye, Camera, Search, Map, User, Plus, Trash2, Save, Crosshair, Lock, Unlock, Calculator, Settings, ChevronDown, ExternalLink, RefreshCw, Scissors, Move, Cloud, Loader2, AlertTriangle, Maximize, HardDrive, Edit2, Check, X, Hand } from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot } from 'firebase/firestore';

// --- FIREBASE SETUP ---
let firebaseConfig = null;
try {
  // eslint-disable-next-line no-undef
  if (typeof __firebase_config !== 'undefined') {
    // eslint-disable-next-line no-undef
    firebaseConfig = JSON.parse(__firebase_config);
  }
} catch (e) { }

const LOCAL_CONFIG = null; 
const activeConfig = firebaseConfig || LOCAL_CONFIG;

let app, auth, db;
if (activeConfig) {
  try {
    app = initializeApp(activeConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  } catch (e) {
    console.error("Firebase init error:", e);
  }
}

const appId = 'mimir-universal-sight'; 

// --- MATH HELPERS ---
const parseDMS = (str) => {
    if (!str) return 0;
    const parts = str.trim().split(/\s+/).map(Number);
    if (parts.length < 1) return 0;
    let val = Math.abs(parts[0]) + (parts[1] || 0)/60 + (parts[2] || 0)/3600;
    return str.trim().startsWith('-') ? -val : val;
};

const formatDMS = (deg, isRa = false) => {
    const sign = deg < 0 ? '-' : (isRa ? '' : '+');
    const abs = Math.abs(deg);
    const d = Math.floor(abs);
    const m = Math.floor((abs - d) * 60);
    const s = ((abs - d - m/60) * 3600).toFixed(1);
    const dd = d.toString().padStart(2, '0');
    const mm = m.toString().padStart(2, '0');
    const ss = s.toString().padStart(4, '0');
    return `${sign}${dd} ${mm} ${ss}`;
};

const App = () => {
  // --- DEFAULT DATA ---
  const DEFAULT_SURVEYS = [
    { name: 'NSNS H-Alpha (Northern)', url: 'https://www.simg.de/nebulae3/dr0_1/halpha8/' },
    { name: 'NSNS OIII (Northern)', url: 'https://www.simg.de/nebulae3/dr0_1/oiii8/' },
    { name: 'NSNS SII (Northern)', url: 'https://www.simg.de/nebulae3/dr0_1/sii8/' },
    { name: 'NSNS RGB (Composite)', url: 'https://www.simg.de/nebulae3/dr0_1/tc8/' },
    { name: 'DSS2 Color (All Sky)', url: 'P/DSS2/color' },
    { name: 'SHASSA H-Alpha (Southern/All)', url: 'P/SHASSA/Halpha' },
  ];

  const isCloudMode = !!db; 

  // --- STATE ---
  const [user, setUser] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [targets, setTargets] = useState([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [activeProfileId, setActiveProfileId] = useState(null);
  const [activeTargetId, setActiveTargetId] = useState(null);
  const [isRenamingProfile, setIsRenamingProfile] = useState(false);
  const [tempProfileName, setTempProfileName] = useState('');

  // View State
  const [currentRa, setCurrentRa] = useState('');
  const [currentDec, setCurrentDec] = useState('');
  const [currentName, setCurrentName] = useState('Loading...');
  const [currentSurvey, setCurrentSurvey] = useState(DEFAULT_SURVEYS[0].url);
  const [customTargetName, setCustomTargetName] = useState('');

  // Zoom & UI
  const [viewFov, setViewFov] = useState(10.0); 
  const [committedViewFov, setCommittedViewFov] = useState(10.0); 
  const debounceRef = useRef(null);
  
  // Lock State: Determines if we allow interaction with the iframe
  const [isMapLocked, setIsMapLocked] = useState(true);
  
  // Calibration
  const [mapXOffset, setMapXOffset] = useState(0);
  const [sidebarCrop, setSidebarCrop] = useState(220); 
  const [showCalibration, setShowCalibration] = useState(false);

  // --- LOAD SAFETY ---
  useEffect(() => {
      const timer = setTimeout(() => setDataLoading(false), 3000);
      return () => clearTimeout(timer);
  }, []);

  // --- STORAGE & AUTH ---
  useEffect(() => {
    if (!isCloudMode) { setDataLoading(false); return; }
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) await signInWithCustomToken(auth, __initial_auth_token);
        else await signInAnonymously(auth);
      } catch (e) { setErrorMsg("Cloud auth failed. Switching to Local."); setDataLoading(false); }
    };
    initAuth();
    onAuthStateChanged(auth, setUser);
  }, [isCloudMode]);

  useEffect(() => {
    if (isCloudMode && user) {
        const profilesCol = collection(db, 'artifacts', appId, 'public', 'data', 'profiles');
        const unsubProfiles = onSnapshot(profilesCol, (snapshot) => {
            const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            items.sort((a, b) => (String(a.name) || '').localeCompare(String(b.name) || ''));
            if (items.length > 0) {
                setProfiles(items);
                setActiveProfileId(prev => items.find(p => p.id === prev) ? prev : items[0].id);
            } else { seedCloudDefaults(); }
        });

        const targetsCol = collection(db, 'artifacts', appId, 'public', 'data', 'targets');
        const unsubTargets = onSnapshot(targetsCol, (snapshot) => {
            const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            items.sort((a, b) => (String(a.name) || '').localeCompare(String(b.name) || ''));
            if (items.length > 0) {
                setTargets(items);
                setActiveTargetId(prev => {
                    if (!prev && items.length > 0) {
                        const first = items[0];
                        setCurrentRa(first.ra); setCurrentDec(first.dec); setCurrentName(first.name);
                        return first.id;
                    }
                    return prev || items[0].id;
                });
            } else { seedCloudDefaults(); }
            setDataLoading(false);
        });
        return () => { unsubProfiles(); unsubTargets(); };
    } else if (!isCloudMode) {
        const localProfiles = JSON.parse(localStorage.getItem('mimir_profiles') || '[]');
        if (localProfiles.length > 0) { setProfiles(localProfiles); setActiveProfileId(localProfiles[0].id); }
        else { const def = { id: 1, name: 'Redcat 51', gear: { focalLength: 250, sensorWidth: 11.3, sensorHeight: 11.3, pixelSize: 3.76 } }; setProfiles([def]); setActiveProfileId(1); }
        
        const localTargets = JSON.parse(localStorage.getItem('mimir_targets') || '[]');
        if (localTargets.length > 0) { 
            setTargets(localTargets); 
            setActiveTargetId(localTargets[0].id); 
            setCurrentRa(localTargets[0].ra); setCurrentDec(localTargets[0].dec); setCurrentName(localTargets[0].name);
        }
        else { 
            const def = { id: 1, name: 'Orion', ra: '05 35 17', dec: '-05 23 28' }; 
            setTargets([def]); setActiveTargetId(1); 
            setCurrentRa(def.ra); setCurrentDec(def.dec); setCurrentName(def.name);
        }
        setDataLoading(false);
    }
  }, [user, isCloudMode]);

  // --- ACTIONS ---
  const seedCloudDefaults = async () => {
      try {
        await setDoc(doc(collection(db, 'artifacts', appId, 'public', 'data', 'profiles')), { name: 'Redcat 51', gear: { focalLength: 250, sensorWidth: 11.3, sensorHeight: 11.3, pixelSize: 3.76 } });
        await setDoc(doc(collection(db, 'artifacts', appId, 'public', 'data', 'targets')), { name: 'Orion', ra: '05 35 17', dec: '-05 23 28' });
      } catch (e) {}
  };
  const saveProfile = async (data) => {
      if (isCloudMode && !user) return;
      if (isCloudMode) {
          if (data.id && String(data.id).length > 5) await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'profiles', data.id), { name: data.name, gear: data.gear }, { merge: true });
          else { const ref = doc(collection(db, 'artifacts', appId, 'public', 'data', 'profiles')); setProfiles(prev => [...prev, {id: ref.id, ...data}]); setActiveProfileId(ref.id); await setDoc(ref, { name: data.name, gear: data.gear }); }
      } else { const newId = data.id || Date.now(); const newP = { ...data, id: newId }; setProfiles(p => data.id ? p.map(x=>x.id===data.id?newP:x) : [...p, newP]); setActiveProfileId(newId); localStorage.setItem('mimir_profiles', JSON.stringify(data.id ? profiles.map(x=>x.id===data.id?newP:x) : [...profiles, newP])); }
  };
  const deleteProfile = async () => { if(profiles.length>1) { if(isCloudMode) await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'profiles', activeProfileId)); else { const n = profiles.filter(p=>p.id!==activeProfileId); setProfiles(n); setActiveProfileId(n[0].id); localStorage.setItem('mimir_profiles', JSON.stringify(n)); } } };
  const saveTargetToDb = async () => {
      const d = { name: customTargetName||currentName||'Unknown', ra: currentRa, dec: currentDec };
      if(isCloudMode) { const ref=doc(collection(db, 'artifacts', appId, 'public', 'data', 'targets')); setTargets(p=>[...p, {id:ref.id, ...d}]); setActiveTargetId(ref.id); await setDoc(ref, d); }
      else { const nId=Date.now(); const n=[...targets, {id:nId, ...d}]; setTargets(n); setActiveTargetId(nId); localStorage.setItem('mimir_targets', JSON.stringify(n)); }
      setCustomTargetName('');
  };
  const deleteTarget = async () => { if(targets.length>1) { if(isCloudMode) await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'targets', activeTargetId)); else { const n=targets.filter(t=>t.id!==activeTargetId); setTargets(n); setActiveTargetId(n[0].id); setCurrentRa(n[0].ra); setCurrentDec(n[0].dec); setCurrentName(n[0].name); localStorage.setItem('mimir_targets', JSON.stringify(n)); } } };

  // --- UI LOGIC ---
  const getActiveProfile = () => profiles.find(p => p.id === activeProfileId) || profiles[0] || { gear: { focalLength: 1 } };
  const activeGear = getActiveProfile().gear || { focalLength: 250, sensorWidth: 11.3, sensorHeight: 11.3, pixelSize: 3.76 };

  useEffect(() => { setTempProfileName(getActiveProfile().name || ''); setIsRenamingProfile(false); }, [activeProfileId, profiles]);
  const updateActiveGear = (f, v) => saveProfile({ id: getActiveProfile().id, name: getActiveProfile().name, gear: { ...activeGear, [f]: Number(v) } });
  const handleRenameSave = () => { if(tempProfileName.trim()) { saveProfile({ id: getActiveProfile().id, name: tempProfileName, gear: activeGear }); setIsRenamingProfile(false); } };
  const loadTargetSelection = (tid) => { const t = targets.find(x => x.id === (isCloudMode ? tid : Number(tid)) || x.id === tid); if(t) { setActiveTargetId(t.id); setCurrentRa(t.ra); setCurrentDec(t.dec); setCurrentName(t.name); } };

  // --- VIEW LOGIC ---
  const calculateSensorFOV = (gear) => {
    const w = 2 * Math.atan((gear.sensorWidth / 2) / gear.focalLength) * (180 / Math.PI);
    const h = 2 * Math.atan((gear.sensorHeight / 2) / gear.focalLength) * (180 / Math.PI);
    return { w, h };
  };
  const sensorFov = calculateSensorFOV(activeGear);
  const sampling = (activeGear.pixelSize / activeGear.focalLength) * 206.265;
  
  // Box sizing now based on the *committed* view fov to avoid flicker
  const boxWidthPercent = Math.min((sensorFov.w / committedViewFov) * 100, 100);
  const boxAspectRatio = activeGear.sensorWidth / activeGear.sensorHeight;

  // Throttled Update
  const handleZoom = useCallback((direction, amount = 0.1) => {
    setViewFov(prev => {
      let next = direction === 'in' ? prev * (1 - amount) : prev * (1 + amount);
      const clamped = Math.min(Math.max(next, 0.1), 100);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => setCommittedViewFov(clamped), 300);
      return clamped;
    });
  }, []);

  const forceReset = () => {
    setCurrentSurvey('P/DSS2/color');
    setViewFov(10.0); setCommittedViewFov(10.0);
    setCurrentName('Reset View (DSS)');
    setMapXOffset(0);
    setSidebarCrop(220);
  };

  const resetZoomOnly = () => { setViewFov(10.0); setCommittedViewFov(10.0); };

  const encodedSurvey = encodeURIComponent(currentSurvey);
  const encodedTarget = encodeURIComponent(`${currentRa} ${currentDec}`);
  const iframeSrc = `https://aladin.u-strasbg.fr/AladinLite/?target=${encodedTarget}&fov=${committedViewFov.toFixed(4)}&survey=${encodedSurvey}&showReticle=false`;

  // --- SYNC ON UNLOCK ---
  // When user clicks "Unlock", we update coordinates based on where the map *actually* is.
  // Since we can't read iframe internals, we trust that when locked, the map is at `currentRa/Dec`.
  // When unlocked, the user can pan freely. We can't easily sync back without Aladin API (non-iframe).
  // But since we are using iframe for robustness, we just let them pan. The Coordinates won't update live, 
  // but the view will be correct. 
  
  return (
    <div className="flex h-screen w-full bg-[#0f172a] text-slate-200 font-sans overflow-hidden fixed inset-0">
      
      {/* SIDEBAR */}
      <div className="w-[400px] flex-none flex flex-col border-r border-slate-700 bg-slate-900 h-full shadow-2xl z-20">
        <div className="p-4 border-b border-slate-700 bg-slate-950">
          <div className="flex items-center gap-3 text-cyan-400 mb-1"><ScanEye className="w-6 h-6" /><h1 className="text-xl font-bold tracking-widest uppercase">Mimir's Sight v2</h1></div>
          <div className="flex items-center justify-between"><p className="text-xs text-slate-500 italic">"Precision before passion."</p><div className={`text-[10px] px-2 py-0.5 rounded flex items-center gap-1 ${isCloudMode ? 'bg-green-900/30 text-green-400' : 'bg-orange-900/30 text-orange-400'}`}>{isCloudMode ? <Cloud className="w-3 h-3"/> : <HardDrive className="w-3 h-3"/>}{isCloudMode ? 'Cloud Connected' : 'Local Storage'}</div></div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {/* GEAR */}
          <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700 space-y-3">
            <div className="flex items-center justify-between text-cyan-400 text-xs font-bold uppercase tracking-wider border-b border-slate-700 pb-2"><span className="flex items-center gap-2"><Telescope className="w-4 h-4"/> Optical Train</span><Settings className="w-3 h-3 opacity-50"/></div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                {dataLoading ? <div className="p-2 text-xs text-slate-500"><Loader2 className="w-3 h-3 animate-spin"/></div> : (
                    <select value={activeProfileId || ''} onChange={(e) => setActiveProfileId(isCloudMode ? e.target.value : Number(e.target.value))} className="w-full bg-slate-900 border border-slate-600 rounded p-2 text-sm appearance-none focus:border-cyan-500 outline-none">{profiles.map(p => <option key={p.id} value={p.id}>{String(p.name)}</option>)}</select>
                )}
                <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-slate-500 pointer-events-none"/>
              </div>
              <button onClick={() => { saveProfile({ name: 'New Rig', gear: { ...activeGear } }); }} className="p-2 bg-cyan-900/30 hover:bg-cyan-900/50 border border-cyan-800 rounded text-cyan-400"><Plus className="w-4 h-4"/></button>
              <button onClick={deleteProfile} className="p-2 bg-red-900/30 hover:bg-red-900/50 border border-red-800 rounded text-red-400"><Trash2 className="w-4 h-4"/></button>
            </div>
            <div>
               <label className="text-[10px] text-slate-400 uppercase mb-1 block">Rig Name</label>
               {isRenamingProfile ? (
                   <div className="flex gap-2">
                       <input type="text" value={tempProfileName} onChange={(e) => setTempProfileName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleRenameSave()} className="flex-1 bg-slate-900 border border-cyan-500 rounded p-1.5 text-sm font-bold text-white outline-none" autoFocus/>
                       <button onClick={handleRenameSave} className="p-1.5 bg-green-900/50 text-green-400 rounded hover:bg-green-900"><Check className="w-4 h-4"/></button>
                       <button onClick={() => setIsRenamingProfile(false)} className="p-1.5 bg-red-900/50 text-red-400 rounded hover:bg-red-900"><X className="w-4 h-4"/></button>
                   </div>
               ) : (
                   <div className="flex items-center justify-between bg-slate-900 border border-slate-600 rounded p-2 group"><span className="text-sm font-bold text-cyan-100 truncate">{getActiveProfile().name}</span><button onClick={() => setIsRenamingProfile(true)} className="text-slate-500 hover:text-cyan-400 opacity-0 group-hover:opacity-100 transition-opacity"><Edit2 className="w-3 h-3"/></button></div>
               )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="text-[10px] text-slate-400 uppercase">Focal Length (mm)</label><input type="number" value={activeGear.focalLength} onChange={(e) => updateActiveGear('focalLength', e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-cyan-100"/></div>
              <div><label className="text-[10px] text-slate-400 uppercase">Pixel Size (µm)</label><input type="number" value={activeGear.pixelSize} onChange={(e) => updateActiveGear('pixelSize', e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-cyan-100"/></div>
              <div><label className="text-[10px] text-slate-400 uppercase">Sensor W (mm)</label><input type="number" value={activeGear.sensorWidth} onChange={(e) => updateActiveGear('sensorWidth', e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-cyan-100"/></div>
              <div><label className="text-[10px] text-slate-400 uppercase">Sensor H (mm)</label><input type="number" value={activeGear.sensorHeight} onChange={(e) => updateActiveGear('sensorHeight', e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-cyan-100"/></div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-700/50">
               <div className="bg-black/40 p-2 rounded"><div className="text-[10px] text-slate-500">Sampling</div><div className="text-sm font-mono text-green-400">{sampling.toFixed(2)}"/px</div></div>
               <div className="bg-black/40 p-2 rounded"><div className="text-[10px] text-slate-500">Sensor FOV</div><div className="text-sm font-mono text-yellow-400">{sensorFov.w.toFixed(2)}° x {sensorFov.h.toFixed(2)}°</div></div>
            </div>
          </div>

          {/* TARGETS */}
          <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700 space-y-3">
            <div className="flex items-center justify-between text-cyan-400 text-xs font-bold uppercase tracking-wider border-b border-slate-700 pb-2"><span className="flex items-center gap-2"><Crosshair className="w-4 h-4"/> Target Coordinates</span></div>
            <div className="flex gap-2">
                <div className="relative flex-1">{dataLoading ? <div className="p-2 text-xs text-slate-500">Loading...</div> : (<select value={activeTargetId || ''} onChange={(e) => loadTargetSelection(e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-2 text-sm appearance-none focus:border-cyan-500 outline-none">{targets.map(t => <option key={t.id} value={t.id}>{String(t.name)}</option>)}</select>)}<ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-slate-500 pointer-events-none"/></div>
                <button onClick={deleteTarget} className="p-2 bg-red-900/30 hover:bg-red-900/50 border border-red-800 rounded text-red-400"><Trash2 className="w-4 h-4"/></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="text-[10px] text-slate-400 uppercase">Right Ascension</label><input type="text" value={currentRa} onChange={(e) => setCurrentRa(e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-white"/></div>
              <div><label className="text-[10px] text-slate-400 uppercase">Declination</label><input type="text" value={currentDec} onChange={(e) => setCurrentDec(e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-1.5 text-sm font-mono text-white"/></div>
            </div>
            <div className="flex gap-2">
                <input type="text" placeholder="New Target Name..." value={customTargetName} onChange={(e) => setCustomTargetName(e.target.value)} className="flex-1 bg-slate-900 border border-slate-600 rounded p-1.5 text-xs text-white"/>
                <button onClick={saveTargetToDb} className="p-2 bg-green-900/30 hover:bg-green-900/50 border border-green-800 rounded text-green-400"><Save className="w-4 h-4"/></button>
            </div>
          </div>

          <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700 space-y-3">
            <div className="flex items-center justify-between text-cyan-400 text-xs font-bold uppercase tracking-wider border-b border-slate-700 pb-2"><span className="flex items-center gap-2"><Map className="w-4 h-4"/> Survey Data</span></div>
            <div className="relative">
              <select value={currentSurvey} onChange={(e) => setCurrentSurvey(e.target.value)} className="w-full bg-slate-900 border border-slate-600 rounded p-2 text-sm appearance-none focus:border-cyan-500 outline-none">{DEFAULT_SURVEYS.map(s => <option key={s.url} value={s.url}>{s.name}</option>)}</select>
              <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-slate-500 pointer-events-none"/>
            </div>
          </div>
        </div>

        {/* FOOTER */}
        <div className="p-4 border-t border-slate-700 bg-slate-950 space-y-2">
           <div className="flex items-center justify-between">
             <button onClick={() => setShowCalibration(!showCalibration)} className={`flex items-center gap-2 text-xs font-bold px-3 py-1 rounded border ${showCalibration ? 'bg-yellow-900/30 border-yellow-700 text-yellow-400' : 'bg-slate-800 border-slate-600 text-slate-400'}`}><Move className="w-3 h-3" /> Calibration</button>
             <button onClick={resetZoomOnly} className="flex items-center gap-1 text-[10px] bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 px-2 py-1 rounded"><Maximize className="w-3 h-3" /> Reset Zoom</button>
           </div>
           
           <div className="text-[10px] text-slate-400 text-right">Zoom: {viewFov.toFixed(1)}°</div>

           {showCalibration && (
             <div className="bg-slate-900/80 p-3 rounded border border-slate-600 space-y-2 mb-2 animate-in fade-in slide-in-from-bottom-2">
                <div><div className="flex justify-between text-[10px] text-slate-400"><span>Target Center Offset</span><span>{mapXOffset}px</span></div><input type="range" min="-400" max="400" step="10" value={mapXOffset} onChange={(e) => setMapXOffset(Number(e.target.value))} className="w-full accent-yellow-500 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer"/></div>
                <div><div className="flex justify-between text-[10px] text-slate-400"><span>Sidebar Crop</span><span>{sidebarCrop}px</span></div><input type="range" min="0" max="600" step="10" value={sidebarCrop} onChange={(e) => setSidebarCrop(Number(e.target.value))} className="w-full accent-red-500 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer"/></div>
             </div>
           )}

           <input type="range" min="0.1" max="20" step="0.1" value={viewFov} onChange={(e) => setViewFov(Number(e.target.value))} onMouseUp={(e) => setCommittedViewFov(Number(e.target.value))} className="w-full accent-cyan-500 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer"/>
           <button onClick={() => setCommittedViewFov(viewFov + 0.0001)} className="w-full mt-2 bg-cyan-700 hover:bg-cyan-600 text-white font-bold py-3 px-4 rounded shadow-lg flex items-center justify-center gap-2 transition-all"><Camera className="w-4 h-4" /> UPDATE SIGHT</button>
        </div>
      </div>

      {/* VIEWPORT */}
      <div 
        className="flex-1 relative bg-black overflow-hidden h-full w-full cursor-crosshair"
      >
        {errorMsg && (<div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80"><div className="bg-red-900/50 p-6 rounded border border-red-500 text-center text-red-200"><AlertTriangle className="w-12 h-12 mx-auto mb-4"/><p>{errorMsg}</p></div></div>)}

        {/* Iframe with TRANSFORM OFFSET for Calibration */}
        <iframe 
          src={iframeSrc}
          title="Sky View"
          className={`absolute border-0 transition-opacity duration-300 ${isMapLocked ? 'pointer-events-none' : 'pointer-events-auto'}`}
          style={{ 
              left: `-${sidebarCrop}px`, 
              width: `calc(100% + ${sidebarCrop * 2}px)`, 
              height: '100%', 
              top: 0,
              transform: `translateX(${mapXOffset}px)` // ONLY shifts iframe, NOT box
          }}
        />

        {isMapLocked && <div className="absolute inset-0 z-10 bg-transparent" />}

        {/* RED BOX - Stays Centered on Screen */}
        <div className="absolute border-2 border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.4)] pointer-events-none z-30 flex items-center justify-center" style={{ width: `${boxWidthPercent}%`, aspectRatio: `${boxAspectRatio}`, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}>
          <div className="w-4 h-0.5 bg-red-500/50 absolute"></div><div className="h-4 w-0.5 bg-red-500/50 absolute"></div>
          <div className="absolute -top-8 left-0 whitespace-nowrap bg-red-900/80 text-red-100 text-[10px] px-2 py-1 rounded border border-red-500/50">{activeGear.focalLength}mm | {activeGear.sensorWidth}x{activeGear.sensorHeight}mm</div>
        </div>

        <div className="absolute top-4 left-0 right-0 flex justify-center pointer-events-none z-40"><div className="bg-black/70 backdrop-blur-md px-6 py-2 rounded-full border border-slate-700 text-slate-200 shadow-xl"><h2 className="text-lg font-bold tracking-widest uppercase text-cyan-400">{currentName}</h2></div></div>

        <button onClick={() => setIsMapLocked(!isMapLocked)} className={`absolute top-4 right-4 z-50 p-3 rounded-full border shadow-xl transition-all ${isMapLocked ? 'bg-cyan-900/90 border-cyan-500 text-cyan-100' : 'bg-red-900/90 border-red-500 text-red-100'}`} title={isMapLocked ? "Image Mode (Locked)" : "Interactive Mode (Unlocked)"}>
          {isMapLocked ? <Lock className="w-5 h-5"/> : <Unlock className="w-5 h-5"/>}
        </button>

        <div className="absolute bottom-4 right-4 z-40 text-right space-y-1 pointer-events-none flex flex-col items-end">
           <div className="bg-black/60 px-3 py-1 rounded text-[10px] text-slate-400">RA: <span className="font-mono text-white">{currentRa}</span></div>
           <div className="bg-black/60 px-3 py-1 rounded text-[10px] text-slate-400">DEC: <span className="font-mono text-white">{currentDec}</span></div>
           <div className="flex gap-2 pointer-events-auto mt-2">
             <button onClick={forceReset} className="inline-flex items-center gap-1 text-[10px] text-yellow-400 hover:text-yellow-300 bg-black/50 px-2 py-1 rounded"><RefreshCw className="w-3 h-3"/> Reset All</button>
             <a href={iframeSrc} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 bg-black/50 px-2 py-1 rounded"><ExternalLink className="w-3 h-3"/> Open raw map</a>
           </div>
        </div>

        {Math.abs(viewFov - committedViewFov) > 0.01 && (
           <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-[1px] transition-all">
              <div className="bg-black/80 text-cyan-400 px-4 py-2 rounded-full text-xs font-bold animate-pulse">Stabilizing View...</div>
           </div>
        )}
      </div>
    </div>
  );
};

export default App;