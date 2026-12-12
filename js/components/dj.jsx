import React from "react";
import ReactDOM from "react-dom";
import "../utils/audio.js";
import Crate from "./crate.jsx";
import Mixer from "./mixer.jsx";
import LightsPreview from "./lights-preview.jsx";
import ButterVisualizer from "./butter.jsx";

const SETTINGS_KEY = 'webdeckdj.performance.v1';
const DEFAULT_SETTINGS = {
  lightsPreview: true,
  background: false,
  waveform: false,
  spectrum: false,
  automaticAnalysis: true,
  detailedTimeline: true
};

const readSettings = () => {
  const settings = { ...DEFAULT_SETTINGS };
  try {
    const saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY));
    Object.keys(settings).forEach((key) => {
      if (saved && typeof saved[key] === 'boolean') settings[key] = saved[key];
    });
  } catch (error) {
    // Private browsing, blocked storage, or old invalid values must not block playback.
  }
  return settings;
};

const getMidiStatusMessage = (status) => {
  if (!status) return '';
  const messages = [];
  if (status.message) messages.push(status.message);
  const lightingMessage = status.lighting && status.lighting.message;
  if (lightingMessage && lightingMessage !== status.message) messages.push(lightingMessage);
  return messages.join(' · ');
};

const useSampleChannel = (samples) => {
  const [selectedId, select] = React.useState(null);
  const [playingId, setPlayingId] = React.useState(null);
  const [error, setError] = React.useState("");
  const audioRef = React.useRef(null);
  const playbackRef = React.useRef({ id: null, url: null, token: 0 });

  const stop = React.useCallback(() => {
    const playback = playbackRef.current;
    const audio = audioRef.current;
    playback.token += 1;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (playback.url) URL.revokeObjectURL(playback.url);
    playback.id = null;
    playback.url = null;
    setPlayingId(null);
  }, []);

  React.useEffect(() => {
    select(current => samples.some(sample => sample.id === current)
      ? current
      : samples.length ? samples[0].id : null);
    const activeId = playbackRef.current.id;
    if (activeId && !samples.some(sample => sample.id === activeId)) stop();
  }, [samples, stop]);

  React.useEffect(() => () => stop(), [stop]);

  const trigger = React.useCallback((id) => {
    const sample = samples.find(item => item.id === id);
    stop();
    setError("");
    const validFile = sample && sample.file instanceof Blob;
    if (!validFile || !sample.file.size) {
      setError("This sample is unavailable. Import its directory again.");
      return;
    }
    select(id);
    const audio = audioRef.current;
    if (!audio) return;
    const playback = playbackRef.current;
    const token = playback.token;
    playback.id = id;
    playback.url = URL.createObjectURL(sample.file);
    window.dj.routeSample(audio);
    audio.volume = 0.35;
    audio.src = playback.url;
    audio.play().then(() => {
      if (playbackRef.current.token === token) setPlayingId(id);
    }).catch(() => {
      if (playbackRef.current.token !== token) return;
      stop();
      setError("Sample could not play. Check the MP3 file and try again.");
    });
  }, [samples, stop]);

  const audioProps = {
    ref: audioRef,
    preload: "none",
    onEnded: stop,
    onError: () => {
      if (!playbackRef.current.id) return;
      stop();
      setError("Sample file is missing or cannot be decoded. Import a playable MP3.");
    }
  };
  return { selectedId, playingId, error, select, trigger, audioProps };
};

const SharedHelp = ({ midiApi, midiStatus }) => {
  const [isOpen, setIsOpen] = React.useState(false);
  const [isPinned, setIsPinned] = React.useState(false);
  const helpRef = React.useRef(null);
  const [midiOpen, setMidiOpen] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen && !midiOpen) return undefined;
    const closeOutside = (event) => {
      if (!helpRef.current?.contains(event.target)) {
        setIsPinned(false);
        setIsOpen(false);
        setMidiOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [isOpen, midiOpen]);

  const togglePinnedHelp = () => {
    setMidiOpen(false);
    setIsPinned((currentlyPinned) => {
      const nextPinned = !currentlyPinned;
      setIsOpen(nextPinned);
      return nextPinned;
    });
  };

  const handleKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setIsPinned(false);
    setIsOpen(false);
    setMidiOpen(false);
  };

  return (
    <div
      ref={helpRef}
      className="shared-help"
      onKeyDown={handleKeyDown}
    >
      <button
        id="shared-dj-help-button"
        type="button"
        className="btn btn-sm btn-outline-light shared-help-button"
        aria-expanded={isOpen}
        aria-controls="shared-dj-help-panel"
        onClick={togglePinnedHelp}
      >
        Help
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline-light midi-popup-button"
        aria-expanded={midiOpen}
        aria-controls="dj-midi-panel"
        onMouseEnter={(event) => event.stopPropagation()}
        onMouseLeave={(event) => event.stopPropagation()}
        disabled={!midiApi}
        onClick={() => {
          setIsOpen(false); setIsPinned(false); setMidiOpen(open => !open);
          if (!midiOpen && midiApi && midiStatus?.code !== 'connected') midiApi.connect();
        }}
      >MIDI</button>
      <div id="dj-midi-panel" className="shared-help-panel midi-popup-panel" role="dialog"
        onMouseEnter={(event) => event.stopPropagation()}
        onMouseLeave={(event) => event.stopPropagation()}
        aria-label="MIDI controller" hidden={!midiOpen}>
        <strong>Numark Total Control</strong>
        <div className="d-flex gap-2 mb-2">
          <button type="button" className="btn btn-sm btn-primary"
            disabled={!midiApi || ['requesting', 'connecting'].includes(midiStatus?.code)}
            onClick={() => midiApi && midiApi.connect(midiStatus && midiStatus.inputs && midiStatus.inputs.length === 1 ? { inputId: midiStatus.inputs[0].id } : {})}>
            Connect
          </button>
          <button type="button" className="btn btn-sm btn-outline-light"
            disabled={!midiApi}
            onClick={() => midiApi && midiApi.disconnect()}>Disconnect</button>
        </div>
        {midiStatus?.inputs?.length > 1 && <div className="mb-2">
          {midiStatus.inputs.map(input => <button key={input.id} type="button" className="btn btn-sm btn-outline-info me-1 mb-1"
            onClick={() => midiApi && midiApi.connect({ inputId: input.id })}>{input.name}</button>)}
        </div>}
        <p className="small mb-2">The guide shows the current input mapping: dual FX modes, independent Samples1/2, Gain-to-pitch, lit pitch-step feedback, playing/paused jog behavior, EQ push-kill, loops, transport, mixing, and crate navigation. Gray controls are not mapped. Browse press enters a folder; Load A/B never starts playback.</p>
        <img className="midi-guide-image" loading="lazy" width="1520" height="1760" src="./assets/midi/numark-total-control/numark-total-control-guide.svg?v=monitor-midi-1" alt="Current WebDeckDJ MIDI mapping for the Numark Total Control; gray controls are unmapped" />
      </div>
      <div
        id="shared-dj-help-panel"
        className="shared-help-panel"
        role="region"
        aria-labelledby="shared-dj-help-button"
        hidden={!isOpen}
      >
        <strong>Mixing with WebDeckDJ</strong>
        <nav className="help-navigation mb-3" aria-label="Site navigation">
          <a href="./dj.html" className="btn btn-sm btn-primary">DJ</a>
          <a href="./index.html" className="btn btn-sm btn-primary">Itunes</a>
          <a href="https://getfrom.net/cms/soundboard.php" className="btn btn-sm btn-primary">Soundboard</a>
        </nav>
        <p><strong>Crate.</strong> Choose a folder or add MP3s. Search filters tracks and folder names in the current directory. Select a track and tap Load A or Load B. The deck loads paused and asks before replacing a playing track. Manage contains remote audio and removal options.</p>
        <p><strong>Waveforms.</strong> Tap the overview to seek, or focus it and use Left and Right to jump five seconds. Home and End jump to either end. The vertical view scrolls past a fixed playhead. Tap its time label to switch between 8 and 35 seconds.</p>
        <p><strong>Beat matching.</strong> Each deck measures beats locally. BPM follows the playback speed. Tap Set beat 1 on the downbeat to correct the count. With B playing, Sync to B matches A to B and aligns A with the next beat. Sync to A does the reverse. Settings controls automatic analysis and extra visuals.</p>
        <p><strong>Cues and loops.</strong> Set Cue marks the current position. Cue returns there and pauses. Press In and then Out to loop a section. Press the lit loop button to exit. For a measured loop, tap 4 / 8 / 16 to choose a length, then Auto to start or stop. Seeking outside a loop exits it. Loading a new track clears that deck’s cue and loop.</p>
        <p><strong>Monitoring.</strong> With a DJ splitter, enable Split cue for headphones on the left and mono speakers on the right. Select PFL A or PFL B to hear a deck before its fader. Cue mix blends that signal with the master in your headphones. Phones adjusts headphone volume. Turn Split cue off for a stereo master.</p>
        <p><strong>Lights.</strong> The preview follows the audience mix, including samples. Choose Bass, Mids, Highs or All. Headphone cues stay private. You can hide the panel in Settings.</p>
        <p><strong>Audio FX.</strong> Choose a strip effect and set Music controls to Effect mix. Each row connects a frequency band to a control. Level follows volume, Hit catches attacks, Flow follows slower swells and Step changes between two values on strong hits. Negative amounts make a control dip on louder notes.</p>
        <p><strong>Mixing.</strong> Try Three bands for five LEDs per band on a 15-LED strip. Tidal sparks puts a meteor over waves. Aurora fade blends two patterns. Depth at zero gives the original pattern. Close Audio FX to use the same fader as Audio mix.</p>
        <p><strong>Light blends.</strong> Choose Shoreline or pair two patterns with Blend with. Cue A or Cue B previews one pattern privately against the master. Link DJ fader follows the mixer and MIDI. Move fully to one end and use Load A or Load B to change the hidden pattern. Keep A or Keep B returns to one pattern.</p>
        <p><strong>Practice.</strong> In the crate, choose Lights practice. Load Window Seat on A and Paper Lanterns on B. Both are 24 seconds at 120 BPM. Try a slow fade from A to B with Shoreline linked, choose Kick flip for short pulses or try Side step to swap the end colors on strong bass hits.</p>
        <p><strong>Mix files.</strong> Open mix loads a pattern and its audio routes from Lights. Save file takes your edits back. Try a mix recalls recent mixes during this session. Your strip settings stay local.</p>
        <p><strong>Connect a strip.</strong> Save any layered scene you need in Lights and disconnect there first. Choose Connect Bluetooth, then Music Strip. The strip immediately follows the master mix. Keep current effect uses the running effect. A layered scene keeps following the music until you choose Replace scene.</p>
        <p><strong>LED count.</strong> Enter the number of LEDs on your strip and press Enter or tap away. Open Audio FX to set it before connecting. This browser remembers the confirmed count for that strip. Forget count clears the preference for future connections.</p>
        <p><strong>Live controls.</strong> Live means the strip is connected. In Effect mix, the main percentage shows the strongest routed input. Each row shows the resulting preview value. With one control selected, the main percentage shows the last confirmed level. Disconnect restores the authored settings and keeps the effect.</p>
        <p><strong>Samples.</strong> Add samples imports a separate folder of clips. Turn either sample knob to select a clip, then tap to play or restart it. Both channels can play at once. Select Sample and Preview Sample in the crate use channel 1.</p>
        <p><strong>FX and EQ.</strong> Turn either FX knob to choose Filter, Echo, Reverb, Flanger, Phaser or Beatgrid. Press it to adjust strength and press again to choose an effect. Changing the effect resets strength to zero. Beatgrid repeats audio using the measured beat map. Tap Bass, Mid or Treble to cut that band by 40 dB and tap again to restore its gain. Keyboard users can turn knobs with arrow keys and press them with Enter or Space.</p>
        <p className="mb-1">Spectrum colors indicate the strongest band.</p>
        <ul>
          <li><span style={{ color: '#FF3262' }}>■</span> Bass</li>
          <li><span style={{ color: '#FFAA00' }}>■</span> Low-mid</li>
          <li><span style={{ color: '#12E772' }}>■</span> Mid</li>
          <li><span style={{ color: '#00C5FF' }}>■</span> High-mid</li>
          <li><span style={{ color: '#A669FF' }}>■</span> Treble</li>
        </ul>
      </div>
    </div>
  );
};

const App = () => {
  const [settings, setSettings] = React.useState(readSettings);
  const changeSetting = React.useCallback((key, enabled) => {
    setSettings((current) => {
      const next = { ...current };
      next[key] = enabled;
      return next;
    });
  }, []);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      // Settings still work for this session when storage is unavailable.
    }
  }, [settings]);

  // Track states
  const [leftTrack, setLeftTrack] = React.useState(null);
  const [rightTrack, setRightTrack] = React.useState(null);
  const crateMidiRef = React.useRef(null);
  // One-way readout shared by the mixer and the optional lights panel.
  const lightFader = React.useRef({ position: 50, receive: null });
  const registerCrateMidiActions = React.useCallback((actions) => {
    crateMidiRef.current = actions;
  }, []);
  const [midiApi, setMidiApi] = React.useState(null);
  const [midiStatus, setMidiStatus] = React.useState({ code: 'loading', message: 'Loading MIDI…' });
  const [crateDirectoryMode, setCrateDirectoryMode] = React.useState(false);
  const [fxSamples, setFxSamples] = React.useState([]);
  const samples1 = useSampleChannel(fxSamples);
  const samples2 = useSampleChannel(fxSamples);
  const midiStatusMessage = getMidiStatusMessage(midiStatus);
  
  // Audio context for potential visualizers
  const [audioContext, setAudioContext] = React.useState(null);
  
  // Analyzer nodes for visualization
  const [leftAnalyzer, setLeftAnalyzer] = React.useState(null);
  const [rightAnalyzer, setRightAnalyzer] = React.useState(null);

  // Initialize audio context for potential future use
  React.useEffect(() => { 
    const audioCtx =  window.dj.audio.getAudioContext();
    setAudioContext(audioCtx); 
    return () => { 
      // No specific cleanup needed for audioContext
    };
  }, []);

  // Separate ownership: changing B must never revoke the still-loaded A URL.
  React.useEffect(() => {
    return () => { if (leftTrack?.url) URL.revokeObjectURL(leftTrack.url); };
  }, [leftTrack]);
  React.useEffect(() => {
    return () => { if (rightTrack?.url) URL.revokeObjectURL(rightTrack.url); };
  }, [rightTrack]);

  const handleSelectLeftTrack = (file) => {
    window.dj.audio.resumeAudioContext();


    const url = window.dj.audio.createAudioFileUrl(file);
    setLeftTrack({ file, url });
  };

  const handleSelectRightTrack = (file) => {
    window.dj.audio.resumeAudioContext();
 

    const url = window.dj.audio.createAudioFileUrl(file);
    setRightTrack({ file, url });
  };
  
  // Get a reference to the analyzer node from the left deck
  const getLeftAnalyzer = React.useCallback((analyzerNode) => {
    console.log("Got left analyzer node:", analyzerNode ? "Yes" : "No");
    setLeftAnalyzer(analyzerNode);
  }, []);
  
  // Get a reference to the analyzer node from the right deck
  const getRightAnalyzer = React.useCallback((analyzerNode) => {
    console.log("Got right analyzer node:", analyzerNode ? "Yes" : "No");
    setRightAnalyzer(analyzerNode);
  }, []);

  return (
    <div className="dj-app">
      <audio id="dj-samples-1-audio" {...samples1.audioProps} />
      <audio id="dj-samples-2-audio" {...samples2.audioProps} />
      <div className="container-fluid p-0 m-0"> 
        <div className="card mb-4 bg-transparent">
          <div
            className="card-body"
            style={{ color: "#fff" }}
          >
            <Mixer 
              lightFader={lightFader}
              fxSamples={fxSamples}
              sampleChannels={[samples1, samples2]}
              settings={settings}
              leftTrack={leftTrack}
              rightTrack={rightTrack}
              getLeftAnalyzer={getLeftAnalyzer}
              getRightAnalyzer={getRightAnalyzer}
               crateMidiRef={crateMidiRef}
               crateDirectoryMode={crateDirectoryMode}
               onMidiApiChange={setMidiApi}
               onMidiStatusChange={setMidiStatus}
            />

            {settings.lightsPreview && <LightsPreview lightFader={lightFader} hasTrack={Boolean(leftTrack || rightTrack)} />}

            <Crate
              leftTrack={leftTrack}
              rightTrack={rightTrack}
              onFxSamplesChange={setFxSamples}
              selectedFxId={samples1.selectedId}
              onSelectFx={samples1.select}
              onPreviewFx={samples1.trigger}
              onSelectLeftTrack={handleSelectLeftTrack}
              onSelectRightTrack={handleSelectRightTrack}
              onRegisterMidiActions={registerCrateMidiActions}
              onMidiDirectoryModeChange={setCrateDirectoryMode}
            />
          </div>
        </div>

        <footer className="dj-tools" aria-label="DJ tools">
          <SharedHelp midiApi={midiApi} midiStatus={midiStatus} />
          {audioContext && (
            <ButterVisualizer
              settings={settings}
              onSettingChange={changeSetting}
            />
          )}
        </footer>
        {midiStatusMessage && <p className={`midi-status-footer${midiStatus?.lighting?.code === 'error' || midiStatus?.code === 'error' ? ' text-warning' : ''}`}
          role="status" aria-live="polite">{midiStatusMessage}</p>}
      </div>
    </div>
  );
};

ReactDOM.render(<App />, document.getElementById("react-root"));
