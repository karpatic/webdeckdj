import React from "react";

// The estimates and waveform thumbnails belong only to the bundled recordings.
// Live deck BPM comes from the beat analysis and current playback rate.
const EXAMPLE_DIRECTORY = {
  name: "Example",
  builtIn: true,
  files: [
    {
      name: "01 — Start Here: Find the Beat",
      path: "examples/dj-tutorial/01-start-here-find-the-beat.mp3",
      peaks: "assets/preview/peaks-0.svg", bpm: "120.0", duration: "02:59"
    },
    {
      name: "02 — Keep It Going: Make the Blend",
      path: "examples/dj-tutorial/02-keep-it-going-make-the-blend.mp3",
      peaks: "assets/preview/peaks-1.svg", bpm: "120.0", duration: "02:59"
    },
    {
      name: "03 — You Did It: Finish the Set",
      path: "examples/dj-tutorial/03-you-did-it-finish-the-set.mp3",
      peaks: "assets/preview/peaks-2.svg", bpm: "122.1", duration: "02:58"
    }
  ]
};

// Optional 12-bar exercise. Like the other examples, these are fetched only
// when the DJ chooses a deck. Opening Lights never loads or starts music.
const LIGHTS_PRACTICE = {
  name: 'builtin:lights', label: 'Lights practice', type: 'music', builtIn: true,
  files: [
    { name: 'Window Seat', path: 'examples/lights-practice/window-seat.mp3',
      peaks: 'assets/preview/window-seat.svg', bpm: '120.0', duration: '00:24' },
    { name: 'Paper Lanterns', path: 'examples/lights-practice/paper-lanterns.mp3',
      peaks: 'assets/preview/paper-lanterns.svg', bpm: '120.0', duration: '00:24' }
  ]
};

// Bundless inserts "new" after throw. Error(message) works with or without it.
const Crate = ({ leftTrack, rightTrack, onSelectLeftTrack, onSelectRightTrack, onFxSamplesChange, selectedFxId, onSelectFx, onPreviewFx, onRegisterMidiActions, onMidiDirectoryModeChange }) => {
  const [directories, setDirectories] = React.useState([]);
  const [bundledFx, setBundledFx] = React.useState([]);
  const [remoteDirectories, setRemoteDirectories] = React.useState([]);
  const allDirectories = bundledFx.concat(directories, remoteDirectories);
  const directoryEntries = [{ ...EXAMPLE_DIRECTORY, name: 'builtin:example', label: 'Example', type: 'music' },
    ...bundledFx, LIGHTS_PRACTICE, ...directories, ...remoteDirectories];
  const [selectedDirectoryKey, setSelectedDirectoryKey] = React.useState('builtin:example');
  const [selectedFileIndex, setSelectedFileIndex] = React.useState(0);
  const [browseFocus, setBrowseFocus] = React.useState('files');
  const [folderPath, setFolderPath] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [manage, setManage] = React.useState(false);
  const focusRowRef = React.useRef(false);
  const [pending, setPending] = React.useState({ left: '', right: '' });
  const loads = React.useRef({ left: null, right: null });
  // Keep an imported MP3 with the same filename from lighting a bundled track's badge.
  const exampleFiles = React.useRef(new WeakMap());
  const [mobileActionKey, setMobileActionKey] = React.useState(null);
  const [isMobileLayout, setIsMobileLayout] = React.useState(() => window.matchMedia('(max-width: 1023px)').matches);
  const pointerGestureRef = React.useRef(null);
  const selectedDirectory = directoryEntries.find(dir => dir.name === selectedDirectoryKey) || directoryEntries[0];
  // A view over the existing root record: indexes still address its original files/IDs.
  const folders = new Map();
  const filesInFolder = [];
  selectedDirectory.files.forEach((file, fileIndex) => {
    let parts = String(file.webkitRelativePath || file.path || file.name).split('/').filter(Boolean);
    const hasRootPrefix = parts[0] === selectedDirectory.label || parts[0] === selectedDirectory.name;
    if (selectedDirectory.builtIn) parts = [file.name];
    else if (parts.length > 1 && hasRootPrefix) parts.shift();
    const relativePath = parts.join('/');
    const prefix = folderPath ? folderPath + '/' : '';
    if (!relativePath.startsWith(prefix)) return;
    const remaining = relativePath.slice(prefix.length).split('/');
    if (remaining.length > 1) {
      const name = remaining[0];
      folders.set(name, { kind: 'folder', name, path: prefix + name });
    } else filesInFolder.push({ kind: 'file', name: file.name || file.title || relativePath, file, fileIndex });
  });
  const folderEntries = Array.from(folders.values()).sort((a, b) => a.name.localeCompare(b.name));
  const queryText = search.trim().toLocaleLowerCase();
  const visibleEntries = folderEntries.concat(filesInFolder).filter(entry =>
    !queryText || entry.name.toLocaleLowerCase().includes(queryText));
  const parentPath = folderPath.split('/').slice(0, -1).join('/');
  if (folderPath && !queryText) {
    visibleEntries.unshift({ kind: 'folder', name: '← Parent folder', path: parentPath });
  }
  const openFolder = (path) => {
    setSearch('');
    setMobileActionKey(null);
    setFolderPath(path);
    setBrowseFocus('files');
    setSelectedFileIndex(0);
    if (browserRef.current) browserRef.current.focus();
  };
  const trackRows = visibleEntries.map((entry, index) => {
    const rowKey = `${selectedDirectory.name}:${folderPath}:${entry.kind}:${entry.path || entry.fileIndex}`;
    if (entry.kind === 'folder') {
      return <button key={rowKey} type="button" aria-pressed={index === selectedFileIndex}
        className={`list-group-item ${index === selectedFileIndex ? 'active' : ''}`}
        onFocus={() => { setMobileActionKey(null); setBrowseFocus('files'); setSelectedFileIndex(index); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); actions.enterSelection(); } }}
        onClick={() => openFolder(entry.path)}>{entry.path ? '📁 ' : ''}{String(entry.name)}</button>;
    }

    const supportsDeckLoad = selectedDirectory.type !== 'fx';
    const actionsOpen = isMobileLayout && supportsDeckLoad && mobileActionKey === rowKey;
    const actionId = `crate-track-actions-${index}`;
    const selectTrack = () => {
      setBrowseFocus('files');
      setSelectedFileIndex(index);
      setMobileActionKey(current => isMobileLayout && supportsDeckLoad && current !== rowKey ? rowKey : null);
    };
    const trackName = String(entry.name);
    const example = selectedDirectory.builtIn && selectedDirectory.type === 'music' ? entry.file : null;
    return <div key={rowKey} className="crate-track-row" data-mobile-action-key={rowKey}>
      <button type="button" aria-pressed={index === selectedFileIndex}
        aria-expanded={isMobileLayout && supportsDeckLoad ? actionsOpen : undefined}
        aria-controls={isMobileLayout && supportsDeckLoad ? actionId : undefined}
        className={`list-group-item ${index === selectedFileIndex ? 'active' : ''}`}
        onFocus={() => {
          setBrowseFocus('files');
          setSelectedFileIndex(index);
          if (mobileActionKey !== rowKey) setMobileActionKey(null);
        }}
        onPointerDown={event => {
          pointerGestureRef.current = { key: rowKey, x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={event => {
          const gesture = pointerGestureRef.current;
          if (!gesture || gesture.key !== rowKey) return;
          if (Math.abs(event.clientX - gesture.x) > 10 || Math.abs(event.clientY - gesture.y) > 10) {
            gesture.moved = true;
          }
        }}
        onPointerCancel={() => { pointerGestureRef.current = null; }}
        onPointerUp={() => {
          const gesture = pointerGestureRef.current;
          window.setTimeout(() => {
            if (pointerGestureRef.current === gesture) pointerGestureRef.current = null;
          }, 0);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            selectTrack();
          }
        }}
        onClick={event => {
          const gesture = pointerGestureRef.current;
          pointerGestureRef.current = null;
          if (gesture && gesture.key === rowKey && gesture.moved) {
            event.preventDefault();
            return;
          }
          selectTrack();
        }}>
        <span className="crate-track-title">{trackName}</span>
        {example && <span className="wd-data">
          <span className="wd-on">
            {exampleFiles.current.get(leftTrack?.file) === example && <b aria-label="On deck A">A</b>}
            {exampleFiles.current.get(rightTrack?.file) === example && <b className="wd-b" aria-label="On deck B">B</b>}
          </span>
          <img src={example.peaks} alt="" />
          <span title="Estimated tempo">{example.bpm} <small>BPM</small></span>
          <span>{example.duration}</span>
        </span>}
      </button>
      {actionsOpen && <div id={actionId} className="crate-track-actions" role="group" aria-label={`Load ${trackName}`}
        onClick={() => setMobileActionKey(null)}>
        <button type="button" className="btn btn-primary" aria-label={`Load left to Deck A: ${trackName}`}
          title="Load left — Deck A" onClick={event => { event.stopPropagation(); loadSelectedTrack('left'); }}>
          <i className="bi bi-box-arrow-in-left" aria-hidden="true"></i>
        </button>
        <button type="button" className="btn btn-success" aria-label={`Load right to Deck B: ${trackName}`}
          title="Load right — Deck B" onClick={event => { event.stopPropagation(); loadSelectedTrack('right'); }}>
          <i className="bi bi-box-arrow-in-right" aria-hidden="true"></i>
        </button>
      </div>}
    </div>;
  });

  React.useEffect(() => {
    const controller = new AbortController();
    const clips = [
      ['owoo', 'Owoo'], ['basketball-horn', 'Basketball Horn'],
      ['knuckles-cracking', 'Knuckles Cracking'], ['kabuki', 'Kabuki']
    ];
    Promise.all(clips.map(async (clip) => {
      const id = clip[0];
      const label = clip[1];
      try {
        const response = await fetch(new URL(`examples/fx/${id}.mp3`, document.baseURI), { signal: controller.signal });
        const contentType = response.headers.get('content-type') || '';
        if (!response.ok || contentType.includes('text/html')) {
          throw Error('Audio unavailable');
        }
        const data = await response.blob();
        return new File([data], `${label}.mp3`, { type: 'audio/mpeg' });
      } catch (error) {
        if (!controller.signal.aborted) console.warn('FX audio unavailable:', id, error.message);
        return new File([], `${label}.mp3`, { type: 'audio/mpeg' });
      }
    })).then(files => {
      if (!controller.signal.aborted) setBundledFx([{
        name: 'builtin:fx', label: 'Samples — Soundboard', type: 'fx', builtIn: true,
        files, fileIds: clips.map(clip => `builtin:fx:${clip[0]}`)
      }]);
    });
    return () => controller.abort();
  }, []);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState("");
  const [remotePanelOpen, setRemotePanelOpen] = React.useState(false);
  const [remoteEndpointInput, setRemoteEndpointInput] = React.useState("");
  const [remotePasswordInput, setRemotePasswordInput] = React.useState("");
  const [remoteStatus, setRemoteStatus] = React.useState("");
  const [remoteBusy, setRemoteBusy] = React.useState(false);
  const remoteConnectionRef = React.useRef(null);
  const fileInputRef = React.useRef(null);
  const filesInputRef = React.useRef(null);
  const fxInputRef = React.useRef(null);
  const browserRef = React.useRef(null);
  const DB_NAME = 'musicCrateDB';
  const STORE_NAME = 'directories';
  const DB_VERSION = 7;

  const initDB = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other crate tabs and reload to open local storage."));
    request.onupgradeneeded = () => {
      const db = request.result;
      // Never delete or migrate existing records to add a folder type.
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'directoryName' });
      }
    };
  });

  const readFileAsArrayBuffer = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });

  const saveDirectoryToDB = async (dir, isNew = false) => {
    const data = await Promise.all(dir.files.map(async (file, index) => {
      // Keep unreadable persisted entries intact until explicitly removed.
      if (!file.size && dir.record?.data?.[index]) return dir.record.data[index];
      return {
        name: file.name, type: file.type, lastModified: file.lastModified,
        size: file.size, path: file.webkitRelativePath || file.name,
        binaryData: await readFileAsArrayBuffer(file)
      };
    }));
    const record = {
      ...dir.record,
      directoryName: dir.name,
      data,
      type: dir.type,
      displayName: dir.label,
      fileIds: dir.fileIds,
      order: dir.order
    };
    const db = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      if (isNew) store.add(record);
      else store.put(record);
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
      transaction.onabort = () => { db.close(); reject(transaction.error || new Error("Save aborted")); };
    });
  };

  const loadDirectoriesFromDB = async () => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readonly');
      const request = transaction.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        const dirs = request.result.map((record) => {
          const entries = Array.isArray(record.data) ? record.data : [];
          const files = entries.map((entry) => {
            const bytes = entry?.binaryData;
            const parts = bytes ? [bytes] : [];
            const file = new File(parts, entry?.name || "Unavailable MP3", {
              type: entry?.type || 'audio/mpeg', lastModified: entry?.lastModified || 0
            });
            const savedPath = entry ? entry.path || entry.webkitRelativePath : '';
            Object.defineProperty(file, 'webkitRelativePath', { value: savedPath || file.name });
            return file;
          });
          const savedIds = Array.isArray(record.fileIds) ? record.fileIds : [];
          return {
            name: record.directoryName,
            label: record.displayName || record.directoryName,
            type: record.type === 'fx' ? 'fx' : 'music',
            order: Number.isFinite(record.order) ? record.order : 0,
            fileIds: files.map((file, index) => savedIds[index] || `${record.directoryName}:${index}`),
            files, record
          };
        });
        dirs.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
        resolve(dirs);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => db.close();
      transaction.onabort = () => { db.close(); reject(transaction.error || new Error("Read aborted")); };
    });
  };

  const deleteDirectoriesFromDB = async (names) => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      names.forEach(name => store.delete(name));
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
      transaction.onabort = () => { db.close(); reject(transaction.error || new Error("Delete aborted")); };
    });
  };

  React.useEffect(() => {
    let cancelled = false;
    loadDirectoriesFromDB().then(dirs => {
      if (!cancelled) setDirectories(dirs);
    }).catch(err => {
      if (!cancelled) setError(`Could not read imported directories: ${err.message}`);
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, []);

  React.useEffect(() => {
    const samples = [];
    allDirectories.forEach(dir => {
      if (dir.type !== 'fx') return;
      dir.files.forEach((file, index) => {
        if (!file.size) return;
        samples.push({ id: dir.fileIds[index], file, label: file.name.replace(/\.[^/.]+$/, ''), directory: dir.label });
      });
    });
    onFxSamplesChange(samples);
  }, [directories, bundledFx, onFxSamplesChange]);

  React.useEffect(() => () => {
    remoteConnectionRef.current = null;
    ['left', 'right'].forEach(deck => {
      if (loads.current[deck]) loads.current[deck].controller.abort();
      loads.current[deck] = null;
    });
  }, []);

  // The in-browser JSX compiler does not emit computed keys in object literals.
  const setPendingTitle = (deck, title) => setPending(previous => deck === 'left'
    ? { ...previous, left: title } : { ...previous, right: title });

  const cancelRemoteLoads = () => {
    ['left', 'right'].forEach(deck => {
      const request = loads.current[deck];
      if (!request || !request.remote) return;
      request.controller.abort();
      loads.current[deck] = null;
      setPendingTitle(deck, '');
    });
  };

  const remoteRequest = async (url, password, signal) => fetch(url, {
    signal,
    method: 'GET',
    headers: { Authorization: `Bearer ${password}` },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer'
  });

  const connectRemoteAudio = async (event) => {
    event.preventDefault();
    if (remoteBusy) return;
    cancelRemoteLoads();
    setRemoteBusy(true);
    setError("");
    setRemoteStatus("");
    try {
      const endpoint = new URL(remoteEndpointInput.trim());
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw Error('Use an HTTPS manifest endpoint without credentials, query parameters, or a fragment.');
      }
      if (!remotePasswordInput) throw Error('Enter the audio password.');
      const response = await remoteRequest(endpoint.href, remotePasswordInput);
      if (!response.ok) throw Error(response.status === 401 ? 'The endpoint or password was not accepted.' : 'The audio endpoint is unavailable.');
      const payload = await response.json();
      if (payload?.version !== 1 || !Array.isArray(payload.albums)) throw Error('The endpoint returned an invalid audio manifest.');
      const albums = payload.albums.map((album, albumIndex) => {
        if (!album || typeof album.name !== 'string' || !album.name.trim() || !Array.isArray(album.tracks)) {
          throw Error('The endpoint returned an invalid album.');
        }
        const files = album.tracks.map((track) => {
          if (!track || typeof track.id !== 'string' || !/^[a-f0-9]{64}$/.test(track.id)
            || typeof track.name !== 'string' || !track.name || !/\.mp3$/i.test(track.name)
            || !Number.isSafeInteger(track.size) || track.size < 1
            || typeof track.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(track.sha256)) {
            throw Error('The endpoint returned invalid track metadata.');
          }
          return { ...track, remote: true };
        });
        return {
          name: `remote:${albumIndex}:${crypto.randomUUID()}`,
          label: album.name,
          type: 'music',
          remote: true,
          files,
          fileIds: files.map(track => track.id)
        };
      });
      remoteConnectionRef.current = { endpoint: endpoint.href, password: remotePasswordInput };
      setRemoteDirectories(albums);
      setRemoteEndpointInput("");
      setRemotePasswordInput("");
      setRemotePanelOpen(false);
      setRemoteStatus(`Connected: ${albums.length} remote album${albums.length === 1 ? '' : 's'}.`);
    } catch (err) {
      remoteConnectionRef.current = null;
      setRemoteDirectories([]);
      setRemoteStatus(err.message || 'Could not connect to remote audio.');
    } finally {
      setRemoteBusy(false);
    }
  };

  const disconnectRemoteAudio = () => {
    cancelRemoteLoads();
    remoteConnectionRef.current = null;
    setRemoteDirectories([]);
    setRemoteEndpointInput("");
    setRemotePasswordInput("");
    setRemoteStatus('Remote audio disconnected.');
    if (selectedDirectory?.remote) {
      setSearch('');
      setSelectedDirectoryKey('builtin:example');
      setFolderPath('');
      setSelectedFileIndex(0);
    }
  };

  const handleDirectorySelect = async (event, type, flatSelectionLabel = '') => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || busy) return;
    const mp3Files = files.filter(file => file.type === 'audio/mpeg' || /\.mp3$/i.test(file.name));
    if (!mp3Files.length) { setError("No MP3 files found in the selected directory."); return; }
    setBusy(true);
    setError("");
    try {
      const directoryMap = new Map();
      mp3Files.sort((a, b) => {
        const aPath = a.webkitRelativePath || a.name;
        const bPath = b.webkitRelativePath || b.name;
        return aPath.localeCompare(bPath);
      });
      mp3Files.forEach(file => {
        const path = file.webkitRelativePath || file.name;
        const parts = path.split('/');
        const label = parts.length > 1 ? parts[0] : flatSelectionLabel || 'Root';
        if (!directoryMap.has(label)) {
          const name = `local:${type}:${crypto.randomUUID()}`;
          directoryMap.set(label, { name, label, type, files: [], fileIds: [], order: Date.now() });
        }
        const dir = directoryMap.get(label);
        dir.fileIds.push(`${dir.name}:${dir.files.length}`);
        dir.files.push(file);
      });
      // Each import is additive, even when an FX folder shares a music folder's name.
      await Promise.all(Array.from(directoryMap.values()).map((dir) => saveDirectoryToDB(dir, true)));
      setDirectories(await loadDirectoriesFromDB());
    } catch (err) {
      setError(`Could not save ${type === 'fx' ? 'samples' : 'music'}: ${err.message}. Existing folders were not replaced.`);
      try { setDirectories(await loadDirectoriesFromDB()); } catch (readError) { /* Keep current library visible. */ }
    } finally { setBusy(false); }
  };

  const handleRemoveTrack = async (dir, index) => {
    if (busy || !window.confirm(`Remove “${dir.files[index].name}” from “${dir.label}”?`)) return;
    setBusy(true);
    setError("");
    try {
      const updated = { ...dir, files: [...dir.files], fileIds: [...dir.fileIds] };
      updated.files.splice(index, 1);
      updated.fileIds.splice(index, 1);
      if (dir.record) {
        updated.record = { ...dir.record, data: [...dir.record.data] };
        updated.record.data.splice(index, 1);
      }
      if (updated.files.length) await saveDirectoryToDB(updated);
      else await deleteDirectoriesFromDB([dir.name]);
      setDirectories(await loadDirectoriesFromDB());
    } catch (err) { setError(`Could not remove track: ${err.message}`); }
    finally { setBusy(false); }
  };

  const handleDeleteDirectory = async (dir) => {
    if (busy || !window.confirm(`Delete the imported ${dir.type} directory “${dir.label}”?`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteDirectoriesFromDB([dir.name]);
      setDirectories(await loadDirectoriesFromDB());
    } catch (err) { setError(`Could not delete directory: ${err.message}`); }
    finally { setBusy(false); }
  };

  const clearImportedMusic = async () => {
    if (busy || !window.confirm("Clear all imported music? Samples and built-in music will stay.")) return;
    setBusy(true);
    setError("");
    try {
      const current = await loadDirectoriesFromDB();
      const names = current.filter(dir => dir.type !== 'fx').map(dir => dir.name);
      await deleteDirectoriesFromDB(names);
      setDirectories(await loadDirectoriesFromDB());
    } catch (err) { setError(`Could not clear imported music: ${err.message}`); }
    finally { setBusy(false); }
  };

  const isPlaying = (deck) => {
    const audio = document.getElementById(deck === 'left' ? 'deck-A-audio' : 'deck-B-audio');
    return Boolean(audio && !audio.paused && !audio.ended);
  };

  // GUI, touch and MIDI loads share one request per deck. A newer selection
  // invalidates the previous request even if its fetch has already resolved.
  const loadSelectedTrack = async (deck) => {
    setMobileActionKey(null);
    const entry = visibleEntries[selectedFileIndex];
    if (browseFocus !== 'files' || !entry || entry.kind !== 'file' || selectedDirectory.type === 'fx') return;
    if (deck !== 'left' && deck !== 'right') return;
    const label = deck === 'left' ? 'A' : 'B';
    const track = entry.file;
    const example = selectedDirectory.builtIn && selectedDirectory.type === 'music';
    const remote = selectedDirectory.remote;
    const connection = remoteConnectionRef.current;
    const ask = () => window.confirm(`Deck ${label} is playing. Stop it and load “${entry.name}”?`);
    if (loads.current[deck]) loads.current[deck].controller.abort();
    const request = { controller: new AbortController(), remote };
    loads.current[deck] = request;
    const current = () => {
      if (loads.current[deck] !== request || request.controller.signal.aborted) return false;
      return !remote || connection === remoteConnectionRef.current;
    };
    try {
      const approved = isPlaying(deck);
      if (approved && !ask()) return;
      setError('');
      let file = track;
      if (example || remote) {
        if (remote && !connection) throw Error('Reconnect remote audio.');
        setPendingTitle(deck, entry.name);
        const url = new URL(remote ? connection.endpoint : track.path, document.baseURI);
        if (remote) url.searchParams.set('track', track.id);
        const response = remote
          ? await remoteRequest(url.href, connection.password, request.controller.signal)
          : await fetch(url, { signal: request.controller.signal });
        if (!current()) return;
        const mimeType = response.headers.get('content-type') || '';
        const type = mimeType.toLowerCase();
        if (!response.ok || type.includes('text/html') || (remote && !type.startsWith('audio/'))) {
          throw Error('Audio unavailable.');
        }
        const data = await response.blob();
        if (!current()) return;
        if (!data.size || (remote && data.size !== track.size)) throw Error('Incomplete audio.');
        file = new File([data], example ? entry.name + '.mp3' : entry.name, { type: type || 'audio/mpeg' });
      }
      const isBlob = file instanceof Blob;
      if (!isBlob || !file.size) {
        setError('This MP3 is unavailable. Import its directory again.');
        return;
      }
      // Playback might have begun while the track was downloading.
      if (!current() || (!approved && isPlaying(deck) && !ask())) return;
      if (example) exampleFiles.current.set(file, track);
      if (deck === 'left') onSelectLeftTrack(file);
      else onSelectRightTrack(file);
      window.dj.navigation.showDecks();
    } catch (err) {
      if (current() && err.name !== 'AbortError') {
        const reason = example ? 'The bundled audio file is unavailable.' :
          remote ? 'Reconnect remote audio and try again.' : 'Check the audio file and try again.';
        setError(`Could not load “${entry.name}” on Deck ${label}. ${reason}`);
      }
    } finally {
      if (loads.current[deck] === request) {
        loads.current[deck] = null;
        setPendingTitle(deck, '');
      }
    }
  };

  React.useEffect(() => {
    if (!selectedDirectory || selectedDirectory.name === selectedDirectoryKey) return;
    setSelectedDirectoryKey(selectedDirectory.name);
    setSelectedFileIndex(0);
    setSearch('');
    setFolderPath('');
  }, [directoryEntries, selectedDirectory, selectedDirectoryKey]);

  React.useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const updateLayout = () => {
      setIsMobileLayout(query.matches);
      if (!query.matches) setMobileActionKey(null);
    };
    updateLayout();
    query.addEventListener('change', updateLayout);
    return () => query.removeEventListener('change', updateLayout);
  }, []);

  React.useEffect(() => {
    if (!mobileActionKey) return undefined;
    const dismissOutside = (event) => {
      const row = event.target.closest && event.target.closest('.crate-track-row');
      if (!row || row.dataset.mobileActionKey !== mobileActionKey) setMobileActionKey(null);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [mobileActionKey]);

  const actions = {
    showDirectories: () => {
      setSearch('');
      setMobileActionKey(null);
      setFolderPath('');
      if (browserRef.current) browserRef.current.focus({ preventScroll: true });
      window.dj.navigation.showDirectory(browserRef.current);
      setBrowseFocus('directories');
      setSelectedDirectoryKey(currentKey => directoryEntries.some(dir => dir.name === currentKey)
        ? currentKey
        : 'builtin:example');
      setSelectedFileIndex(0);
    },
    moveSelection: (delta) => {
      setMobileActionKey(null);
      if (browseFocus === 'directories') {
        setSearch('');
        const length = directoryEntries.length;
        if (!length) return;
        setSelectedDirectoryKey(currentKey => {
          const currentIndex = Math.max(0, directoryEntries.findIndex(dir => dir.name === currentKey));
          const moved = currentIndex + delta;
          const wrapped = moved % length + length;
          const nextIndex = wrapped % length;
          return directoryEntries[nextIndex].name;
        });
        setSelectedFileIndex(0);
        return;
      }
      if (!selectedDirectory) return;
      const length = visibleEntries.length;
      if (!length) return;
      setSelectedFileIndex(index => {
        const moved = index + delta;
        const wrapped = moved % length + length;
        return wrapped % length;
      });
    },
    enterSelection: () => {
      if (!selectedDirectory) return;
      if (browseFocus === 'directories') {
        openFolder('');
        setSelectedDirectoryKey(selectedDirectory.name);
        return;
      }
      const entry = visibleEntries[selectedFileIndex];
      if (entry && entry.kind === 'folder') openFolder(entry.path);
    },
    loadSelection: loadSelectedTrack
  };
  const handleBrowseKey = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusRowRef.current = true;
      actions.moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'ArrowRight' || event.key === 'Enter' && event.target === event.currentTarget) {
      event.preventDefault();
      actions.enterSelection();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (mobileActionKey) setMobileActionKey(null);
      else actions.showDirectories();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (folderPath) openFolder(parentPath);
      else actions.showDirectories();
    }
  };
  React.useLayoutEffect(() => {
    if (onRegisterMidiActions) onRegisterMidiActions(actions);
    return () => { if (onRegisterMidiActions) onRegisterMidiActions(null); };
  }, [browseFocus, folderPath, directoryEntries, selectedDirectory, selectedDirectoryKey, selectedFileIndex, search, onRegisterMidiActions]);

  React.useLayoutEffect(() => {
    const container = browserRef.current;
    if (!container) return;
    const pane = container.querySelector(browseFocus === 'directories' ? '.crate-directories' : '.crate-files');
    const row = pane && pane.querySelector('.list-group-item.active');
    const focusRow = focusRowRef.current;
    focusRowRef.current = false;
    if (!row) return;
    // Do not move the page or steal focus from a search or a MIDI gesture.
    if (focusRow) row.focus({ preventScroll: true });
    const bounds = pane.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) pane.scrollTop += item.top - bounds.top - 3;
    else if (item.bottom > bounds.bottom) pane.scrollTop += item.bottom - bounds.bottom + 3;
    if (item.left < bounds.left) pane.scrollLeft += item.left - bounds.left - 3;
    else if (item.right > bounds.right) pane.scrollLeft += item.right - bounds.right + 3;
  }, [browseFocus, selectedDirectoryKey, folderPath, selectedFileIndex, search, visibleEntries.length]);

  React.useEffect(() => {
    if (onMidiDirectoryModeChange) onMidiDirectoryModeChange(browseFocus === 'directories');
  }, [browseFocus, onMidiDirectoryModeChange]);

  React.useEffect(() => {
    setSelectedFileIndex(index => Math.min(index, Math.max(0, visibleEntries.length - 1)));
  }, [visibleEntries.length]);

  const selectedEntry = visibleEntries[selectedFileIndex];
  const selectedFile = selectedEntry && selectedEntry.kind === 'file' ? selectedEntry.file : null;
  const selectedSourceIndex = selectedFile ? selectedEntry.fileIndex : -1;
  const selectedSampleId = selectedDirectory.fileIds ? selectedDirectory.fileIds[selectedSourceIndex] : null;

  const loadDisabled = !selectedFile || browseFocus !== 'files';
  const selectedTitle = browseFocus === 'directories' ? selectedDirectory.label :
    selectedEntry ? selectedEntry.name : queryText ? 'No matches' : 'Empty folder';
  return (
    <div className="card bg-transparent wd-crate">
      <div className="card-header"><h5>Music crate</h5></div>
      <div className="card-body">
        <div className="wd-toolbar">
          <input className="wd-search" type="search" placeholder="Search this folder" aria-label="Search this folder"
            value={search} onFocus={() => setBrowseFocus('files')}
            onChange={event => {
              setSearch(event.target.value);
              setBrowseFocus('files');
              setMobileActionKey(null);
              setSelectedFileIndex(0);
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                actions.moveSelection(event.key === 'ArrowDown' ? 1 : -1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                actions.enterSelection();
              }
            }} />
          <button className="btn btn-primary" disabled={busy} onClick={() => fileInputRef.current.click()}>Add folder</button>
          <button className="btn btn-outline-primary" disabled={busy} onClick={() => filesInputRef.current.click()}>Add files</button>
          <button className="btn btn-outline-info" disabled={busy} onClick={() => fxInputRef.current.click()}>Add samples</button>
          <button type="button" className="btn btn-outline-light wd-manage-toggle"
            aria-expanded={manage} aria-controls="wd-management" onClick={() => {
              setManage(open => !open);
              setRemotePanelOpen(false);
              setRemotePasswordInput('');
            }}>Manage</button>
        </div>
        {manage && <div className="wd-management" id="wd-management">
          <button type="button" className="btn btn-outline-light" disabled={remoteBusy}
            onClick={() => setRemotePanelOpen(open => !open)}>Connect Audio</button>
          {!selectedDirectory.builtIn && !selectedDirectory.remote && <button type="button"
            className="btn btn-sm btn-outline-danger" disabled={busy || loadDisabled}
            onClick={() => handleRemoveTrack(selectedDirectory, selectedSourceIndex)}>Remove selected MP3</button>}
          {!selectedDirectory.builtIn && !selectedDirectory.remote && <button type="button"
            className="btn btn-sm btn-outline-danger" disabled={busy}
            onClick={() => handleDeleteDirectory(selectedDirectory)}>Delete directory</button>}
          {remoteDirectories.length > 0 && <button type="button" className="btn btn-outline-warning"
            disabled={remoteBusy} onClick={disconnectRemoteAudio}>Disconnect Audio</button>}
          <button className="btn btn-danger" disabled={busy} onClick={clearImportedMusic}>Clear Imported Music</button>
        </div>}
        {remotePanelOpen && <form className="remote-audio-connect mb-3" onSubmit={connectRemoteAudio}>
          <label>Manifest endpoint
            <input type="url" required value={remoteEndpointInput} autoCapitalize="none" autoCorrect="off" spellCheck="false"
              placeholder="https://…" onChange={event => setRemoteEndpointInput(event.target.value)} />
          </label>
          <label>Password
            <input type="password" required value={remotePasswordInput} autoComplete="off"
              onChange={event => setRemotePasswordInput(event.target.value)} />
          </label>
          <button type="submit" className="btn btn-sm btn-primary" disabled={remoteBusy}>{remoteBusy ? 'Connecting…' : 'Connect'}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={remoteBusy}
            onClick={() => { setRemotePanelOpen(false); setRemotePasswordInput(""); }}>Cancel</button>
        </form>}
        <input type="file" ref={fileInputRef} webkitdirectory="true" directory="true" multiple accept=".mp3,audio/mpeg" hidden onChange={event => handleDirectorySelect(event, 'music')} />
        <input type="file" ref={filesInputRef} data-selection="files" multiple accept=".mp3,audio/mpeg" hidden
          onChange={event => handleDirectorySelect(event, 'music', 'Selected MP3s')} />
        <input type="file" ref={fxInputRef} webkitdirectory="true" directory="true" multiple accept=".mp3,audio/mpeg" hidden onChange={event => handleDirectorySelect(event, 'fx')} />
        {error && <p role="alert">{error}</p>}
        {remoteStatus && <p role="status">{remoteStatus}</p>}
        {busy && <p role="status">Updating crate…</p>}
        {pending.left && <p className="wd-pending" role="status">Loading A · {pending.left}</p>}
        {pending.right && <p className="wd-pending" role="status">Loading B · {pending.right}</p>}
        <div className="wd-load">
          <span className="wd-selected" role="status" title={selectedTitle}>{selectedTitle}</span>
          {selectedDirectory.type !== 'fx' && <button type="button" className="btn btn-sm btn-primary"
            aria-label="Load to Deck A" disabled={loadDisabled} onClick={() => loadSelectedTrack('left')}>Load A</button>}
          {selectedDirectory.type !== 'fx' && <button type="button" className="btn btn-sm btn-success"
            aria-label="Load to Deck B" disabled={loadDisabled} onClick={() => loadSelectedTrack('right')}>Load B</button>}
          {selectedDirectory.type === 'fx' && <button type="button" className="btn btn-sm btn-outline-info"
            aria-pressed={selectedFxId === selectedSampleId} disabled={loadDisabled || !selectedFile.size}
            onClick={() => onSelectFx(selectedSampleId)}>Select Sample</button>}
          {selectedDirectory.type === 'fx' && <button type="button" className="btn btn-sm btn-outline-info"
            disabled={loadDisabled || !selectedFile.size}
            onClick={() => onPreviewFx(selectedSampleId)}>Preview Sample</button>}
        </div>
        <div className="crate-browser" ref={browserRef} tabIndex={-1} onKeyDown={handleBrowseKey}>
          <div className="crate-directories" aria-label="Folders" data-browse-focus={browseFocus === 'directories'}>
            <button type="button" className="btn btn-sm btn-outline-secondary" aria-label="Directory" onClick={actions.showDirectories}>Directory</button>
            {directoryEntries.map(dir => (
              <button key={dir.name} type="button" className={`list-group-item list-group-item-action ${selectedDirectory && selectedDirectory.name === dir.name ? 'active' : ''}`}
                onFocus={() => { setSearch(''); setMobileActionKey(null); setBrowseFocus('directories'); setFolderPath(''); setSelectedDirectoryKey(dir.name); setSelectedFileIndex(0); }}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); actions.enterSelection(); } }}
                onClick={() => { openFolder(''); setSelectedDirectoryKey(dir.name); }}>
                {String(dir.label || dir.name)}
              </button>
            ))}
          </div>
          <div className="crate-files" aria-label="Files" data-browse-focus={browseFocus === 'files'}>
            {folderPath && queryText && <button type="button" className="btn btn-sm btn-outline-light mb-2"
              onClick={() => openFolder(parentPath)}>← Parent folder</button>}
            {folderPath && <p className="small mb-2">{String(selectedDirectory.label || selectedDirectory.name)} / {folderPath}</p>}
            {trackRows}
            {!visibleEntries.length && <p className="wd-empty">{queryText ? 'No matches in this folder.' : 'This folder is empty.'}</p>}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Crate;
