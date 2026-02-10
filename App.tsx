import React, { useState, useRef, useEffect } from 'react';
import { VideoPlayer, VideoPlayerHandle } from './components/VideoPlayer';
import { ChatSidebar } from './components/ChatSidebar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Message, User, AIStatus, AppState, SessionConfig } from './types';
import { chatWithGemini, generateSummaryAndQuiz, generateCatchUpSummary } from './services/geminiService';
import { dbSaveUser, dbSaveSessionConfig, dbSaveMessages, dbGetMessages, dbGetSessionById, dbGetUserById, dbClearAll } from './services/database';
import { p2pService, P2PPayload } from './services/p2pService';
import { BookOpen, Sparkles, Layout, Users, Play, Upload, Link as LinkIcon, Share2, LogIn, Disc, Type, AlertCircle, ArrowRight, FileVideo, Youtube, Trash2, Wifi, ScanEye } from 'lucide-react';

const INITIAL_MESSAGES: Message[] = [
  {
    id: 'm1',
    userId: 'gemini',
    text: "Welcome to Cine-Mind! I'm ready to watch with you. I'll keep my answers short so you can focus on the video.",
    timestamp: Date.now(),
    type: 'text'
  }
];

// Helper to fetch YouTube Title
const fetchYoutubeTitle = async (url: string): Promise<string> => {
  try {
    const response = await fetch(`https://noembed.com/embed?url=${url}`);
    const data = await response.json();
    return data.title || "";
  } catch (e) {
    console.error("Could not fetch title", e);
    return "";
  }
};

function CineMindApp() {
  // --- STATE ---
  const [appState, setAppState] = useState<AppState>(AppState.AUTH);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  
  // Session Configuration
  const [sessionInput, setSessionInput] = useState<{type: 'URL' | 'FILE', url: string, file: File | null}>({
    type: 'FILE', url: '', file: null 
  });
  const [sessionMode, setSessionMode] = useState<'SOLO' | 'GROUP' | null>(null);
  const [sessionTopic, setSessionTopic] = useState('');
  const [isLoadingTitle, setIsLoadingTitle] = useState(false); 

  // Active Session Data
  const [activeConfig, setActiveConfig] = useState<SessionConfig | null>(null);
  const [pendingJoinConfig, setPendingJoinConfig] = useState<Partial<SessionConfig> | null>(null);
  
  const [messages, setMessages] = useState<Message[]>(INITIAL_MESSAGES);
  const [aiStatus, setAiStatus] = useState<AIStatus>(AIStatus.IDLE);
  const [users, setUsers] = useState<User[]>([]);
  const [inviteLink, setInviteLink] = useState<string>("");
  const [isVideoEnded, setIsVideoEnded] = useState(false);
  const [isP2PConnected, setIsP2PConnected] = useState(false);
  const [videoState, setVideoState] = useState<{ isPlaying: boolean; currentTime: number }>({ isPlaying: false, currentTime: 0 });

  // Refs
  const videoPlayerRef = useRef<VideoPlayerHandle>(null);
  const hostModeRef = useRef<boolean>(false);

  // --- INITIALIZATION ---
  useEffect(() => {
    // Check for existing session in URL
    const params = new URLSearchParams(window.location.search);
    const session = params.get('session');
    
    // Attempt to recover user from Local DB if exists (Auto-login potential)
    const url = params.get('url');
    const type = params.get('type') as 'URL' | 'FILE';
    const mode = params.get('mode') as 'GROUP' | 'SOLO';
    const title = params.get('title'); // New: Read title from URL

    if (session) {
      setPendingJoinConfig({
        sessionId: session,
        videoUrl: url || '',
        videoSourceType: type || 'URL',
        mode: mode || 'GROUP',
        videoTitle: title ? decodeURIComponent(title) : undefined
      });
      
      const existingMsgs = dbGetMessages(session);
      if (existingMsgs && existingMsgs.length > 0) {
        // We found a session history!
      }
    }
    
    // Cleanup P2P on unmount
    return () => {
        p2pService.disconnect();
    }
  }, []);

  // --- DATA PERSISTENCE ---
  useEffect(() => {
    if (activeConfig && messages.length > 0) {
      dbSaveMessages(activeConfig.sessionId, messages);
    }
  }, [messages, activeConfig]);

  useEffect(() => {
    if (currentUser) {
      dbSaveUser(currentUser);
    }
  }, [currentUser]);

  // --- P2P LISTENER ---
  useEffect(() => {
      if (!activeConfig || activeConfig.mode !== 'GROUP') return;

      // If host, provide state for late joiners
      if (hostModeRef.current) {
        p2pService.setStateProvider(() => ({ messages, users }));
      }

      const unsubscribe = p2pService.subscribe((payload: P2PPayload) => {
          console.log('[App] P2P Received:', payload.type);
          
          if (payload.type === 'CHAT_MESSAGE') {
              setMessages(prev => {
                  if (prev.find(m => m.id === payload.message.id)) return prev;
                  return [...prev, payload.message];
              });

              // If I'm host and it's a user message, generate AI response and broadcast
              if (hostModeRef.current && payload.message.userId !== 'gemini') {
                  (async () => {
                      try {
                        setAiStatus(AIStatus.GENERATING);

                        const contextFrame = undefined; // Host can optionally capture frame if available
                        const contextTimestamp = payload.message.relatedTimestamp || 0;
                        const history = messages.filter(m => m.userId !== 'system').map(m => ({ role: m.userId === 'gemini' ? 'model' : 'user', content: m.text })).slice(-10);

                        const aiResponseText = await chatWithGemini(history, payload.message.text, contextFrame, contextTimestamp, activeConfig?.videoUrl, activeConfig?.videoTitle);

                        const aiMsg: Message = {
                          id: (Date.now() + 2).toString(),
                          userId: 'gemini',
                          text: aiResponseText,
                          timestamp: Date.now(),
                          type: 'text',
                          relatedTimestamp: contextTimestamp
                        };

                        setMessages(prev => [...prev, aiMsg]);
                        p2pService.broadcast({ type: 'CHAT_MESSAGE', message: aiMsg });
                      } catch (e) {
                        console.error('AI generation error on host', e);
                      } finally {
                        setAiStatus(AIStatus.IDLE);
                      }
                  })();
              }
          }
          
          if (payload.type === 'USER_JOIN') {
              setUsers(prev => {
                  if (prev.find(u => u.id === payload.user.id)) return prev;
                  const newUsers = [...prev, payload.user];

                  // If I am Host, send current state (messages, users) to this new user immediately
                  if (hostModeRef.current) {
                      p2pService.send({ 
                          type: 'STATE_SYNC', 
                          messages: messages, 
                          users: newUsers
                      });
                      // Sync video state to new user
                      setTimeout(() => {
                          p2pService.send({
                              type: 'SYNC_VIDEO',
                              state: videoState.isPlaying ? 'PLAY' : 'PAUSE',
                              timestamp: videoState.currentTime
                          });
                      }, 500);
                  }

                  return newUsers;
              });
          }

              if (payload.type === 'REQUEST_STATE') {
             // Host Logic: Send History
             if (hostModeRef.current) {
              const state = p2pService.getState();
              p2pService.send({ 
                  type: 'STATE_SYNC', 
                  messages: state.messages, 
                  users: state.users 
              });
             }
          }

          if (payload.type === 'ANALYZE_REQUEST') {
              // Host should perform analysis and broadcast result
              if (hostModeRef.current) {
                  (async () => {
                      try {
                        setAiStatus(AIStatus.ANALYZING);
                        const prompt = detailedAnalyzePrompt(payload.timestamp, activeConfig?.videoTitle, payload.videoUrl);
                        const aiResponseText = await chatWithGemini([], prompt, payload.base64, payload.timestamp, payload.videoUrl, activeConfig?.videoTitle);

                        const resultMsg: Message = {
                          id: Date.now().toString(),
                          userId: 'gemini',
                          text: aiResponseText,
                          timestamp: Date.now(),
                          type: 'analysis',
                          relatedTimestamp: payload.timestamp
                        };

                        setMessages(prev => [...prev, resultMsg]);
                        p2pService.broadcast({ type: 'CHAT_MESSAGE', message: resultMsg });
                      } catch (e) {
                        console.error('Analysis error on host', e);
                      } finally {
                        setAiStatus(AIStatus.IDLE);
                      }
                  })();
              }
          }

          if (payload.type === 'STATE_SYNC') {
              // Guest Logic: Receive History
              console.log("Syncing state from host...");
              setMessages(payload.messages);
              setUsers(payload.users);
              // Persist users to local DB
              payload.users.forEach(u => dbSaveUser(u));
              setIsP2PConnected(true);
          }
          
          if (payload.type === 'SYNC_VIDEO') {
              if (videoPlayerRef.current) {
                  if (payload.state === 'PLAY') videoPlayerRef.current.play();
                  if (payload.state === 'PAUSE') videoPlayerRef.current.pause();
                  if (payload.state === 'SEEK') videoPlayerRef.current.seekTo(payload.timestamp);
              }
          }
      });

      return () => unsubscribe();
  }, [activeConfig, messages, users]);

  // --- HANDLERS: AUTH ---
  const handleLogin = (name: string, avatarId: number, manualSessionId?: string) => {
    const newUser: User = {
      id: `u_${Date.now()}_${Math.floor(Math.random()*100)}`,
      name: name,
      avatar: `https://picsum.photos/id/${avatarId}/200`,
      isOnline: true,
      progress: 0
    };
    setCurrentUser(newUser);
    
    // Priority 1: Pending Link Join
    if (pendingJoinConfig) {
       finalizeJoin(pendingJoinConfig, newUser);
       return;
    } 

    // Priority 2: Manual ID Join
    if (manualSessionId) {
       const existingConfig = dbGetSessionById(manualSessionId);
       const manualConfig: Partial<SessionConfig> = existingConfig || {
         sessionId: manualSessionId,
         mode: 'GROUP',
         videoSourceType: 'URL',
         videoUrl: '' 
       };
       finalizeJoin(manualConfig, newUser);
       return;
    }

    setUsers([newUser]);
    setAppState(AppState.SETUP);
  };

  const finalizeJoin = async (config: Partial<SessionConfig>, user: User) => {
    const finalConfig: SessionConfig = {
        sessionId: config.sessionId!,
        mode: config.mode || 'GROUP',
        videoSourceType: config.videoSourceType || 'URL',
        videoUrl: config.videoUrl || '', 
        inviteLink: window.location.href,
        videoTitle: config.videoTitle 
    };

    setActiveConfig(finalConfig);
    dbSaveSessionConfig(finalConfig);
    setInviteLink(finalConfig.inviteLink || window.location.href);
    
    // Init P2P as Guest
    p2pService.setHostMode(false);
    // Guest uses a random ID, but connects to Host ID (Session ID)
    await p2pService.init(`guest_${user.id}`); 
    p2pService.connect(finalConfig.sessionId);
    
    // Announce Join
    setTimeout(() => {
        p2pService.send({ type: 'USER_JOIN', user: user });
        // Request host state (which will include video sync)
        p2pService.send({ type: 'REQUEST_STATE' });
    }, 1000);

    // Add local user and persist
    setUsers(prev => {
      if (prev.find(u => u.id === user.id)) return prev;
      const next = [...prev, user];
      dbSaveUser(user);
      return next;
    }); // Will be updated by sync if host sends state
    setAppState(AppState.WATCHING);
  };

  // --- HANDLERS: SESSION SETUP ---
  const summaryGeneratedRef = useRef(false);

  const handleStartSession = async () => {
    // reset summary flag when starting a new session
    summaryGeneratedRef.current = false;

    const isUrl = sessionInput.type === 'URL';
    if (isUrl && !sessionInput.url) return alert("Please enter a video URL");
    if (!isUrl && !sessionInput.file) return alert("Please upload a video file");
    if (!sessionMode) return alert("Please select a session mode (Solo or Group)");

    setIsLoadingTitle(true);
    let fetchedTitle = "";
    
    // Fetch Title for Context
    if (isUrl && (sessionInput.url.includes('youtube') || sessionInput.url.includes('youtu.be'))) {
      fetchedTitle = await fetchYoutubeTitle(sessionInput.url);
    }
    
    const finalTitle = fetchedTitle || sessionTopic || "Shared Video";
    const finalUrl = isUrl ? sessionInput.url : URL.createObjectURL(sessionInput.file!);
    const newSessionId = Math.random().toString(36).substring(7);
    const currentBase = window.location.href.split('?')[0]; 
    let link = "";
    
    if (sessionInput.type === 'URL') {
      const params = new URLSearchParams();
      params.set('session', newSessionId);
      params.set('mode', 'GROUP');
      params.set('type', 'URL');
      params.set('url', finalUrl); 
      // Enhance Link with Title
      if (finalTitle) params.set('title', encodeURIComponent(finalTitle));
      
      link = `${currentBase}?${params.toString()}`;
    } else {
      link = "Local file sharing not supported via link.";
    }

    const newConfig: SessionConfig = {
      sessionId: newSessionId,
      mode: sessionMode,
      videoSourceType: sessionInput.type,
      videoUrl: finalUrl,
      videoTitle: finalTitle, 
      videoFile: sessionInput.file || undefined,
      inviteLink: link
    };

    setActiveConfig(newConfig);
    dbSaveSessionConfig(newConfig);
    setInviteLink(link);
    setMessages(INITIAL_MESSAGES);
    setIsVideoEnded(false);
    setUsers(currentUser ? [currentUser] : []);
    
    // Init P2P as Host
    if (sessionMode === 'GROUP') {
        p2pService.setHostMode(true);
        hostModeRef.current = true;
        await p2pService.init(newSessionId); // Host uses SessionID as PeerID
        setIsP2PConnected(true);
    }

    setSessionInput({ type: 'URL', url: '', file: null });
    setSessionMode(null);
    setSessionTopic('');
    setIsLoadingTitle(false);
    setVideoState({ isPlaying: false, currentTime: 0 });

    setAppState(AppState.WATCHING);
  };

  const copyInviteLink = () => {
    if (inviteLink && inviteLink.startsWith('http')) {
      navigator.clipboard.writeText(inviteLink);
      alert("Link copied!");
    } else if(activeConfig?.sessionId) {
      navigator.clipboard.writeText(activeConfig.sessionId);
      alert("Session ID copied!");
    }
  };
  
  const handleResetData = () => {
      if(confirm("Reset all Cine-Mind data? This is useful for demos.")) {
          dbClearAll();
          window.location.href = window.location.pathname; // Hard reload to clear state
      }
  };

  // --- HANDLERS: CHAT & AI ---
  const handleUserMessage = async (text: string) => {
    if (!currentUser) return;

    const userMsg: Message = {
      id: Date.now().toString(),
      userId: currentUser.id,
      text,
      timestamp: Date.now(),
      type: 'text'
    };

    // Always update local UI immediately
    setMessages(prev => [...prev, userMsg]);

    // GROUP mode: if I'm host, broadcast to everyone and generate AI locally; if I'm guest, send to host only
    if (activeConfig?.mode === 'GROUP') {
        if (hostModeRef.current) {
            // Host: broadcast user message to attendees
            p2pService.broadcast({ type: 'CHAT_MESSAGE', message: userMsg });
            // Generate AI response as host and broadcast
            setAiStatus(AIStatus.GENERATING);

            let contextFrame: string | undefined;
            let contextTimestamp = 0;

            if (videoPlayerRef.current) {
               const frameData = videoPlayerRef.current.captureFrame();
               if (frameData) {
                 contextFrame = frameData.base64;
                 contextTimestamp = frameData.timestamp;
               }
            }

            const history = messages.filter(m => m.userId !== 'system').map(m => ({
              role: m.userId === 'gemini' ? 'model' : 'user',
              content: m.text
            })).slice(-10);

            const aiResponseText = await chatWithGemini(
                history, 
                text, 
                contextFrame, 
                contextTimestamp,
                activeConfig?.videoUrl,
                activeConfig?.videoTitle
            );

            const aiMsg: Message = {
              id: (Date.now() + 1).toString(),
              userId: 'gemini',
              text: aiResponseText,
              timestamp: Date.now(),
              type: 'text',
              relatedTimestamp: contextTimestamp
            };

            setMessages(prev => [...prev, aiMsg]);
            p2pService.broadcast({ type: 'CHAT_MESSAGE', message: aiMsg });
            setAiStatus(AIStatus.IDLE);
        } else {
            // Guest: send user message to host and DO NOT generate locally to avoid duplicates
            p2pService.send({ type: 'CHAT_MESSAGE', message: userMsg });
        }
        return;
    }

    // SOLO mode: run AI locally
    setAiStatus(AIStatus.GENERATING);

    let contextFrame: string | undefined;
    let contextTimestamp = 0;

    if (videoPlayerRef.current) {
       const frameData = videoPlayerRef.current.captureFrame();
       if (frameData) {
         contextFrame = frameData.base64;
         contextTimestamp = frameData.timestamp;
       }
    }

    const history = messages.filter(m => m.userId !== 'system').map(m => ({
      role: m.userId === 'gemini' ? 'model' : 'user',
      content: m.text
    })).slice(-10);

    const aiResponseText = await chatWithGemini(
        history, 
        text, 
        contextFrame, 
        contextTimestamp,
        activeConfig?.videoUrl,
        activeConfig?.videoTitle
    );

    const aiMsg: Message = {
      id: (Date.now() + 1).toString(),
      userId: 'gemini',
      text: aiResponseText,
      timestamp: Date.now(),
      type: 'text',
      relatedTimestamp: contextTimestamp
    };

    setMessages(prev => [...prev, aiMsg]);
    setAiStatus(AIStatus.IDLE);
  };

  // --- HANDLERS: VIDEO SYNC ---
  const handleSyncPlay = (timestamp: number) => {
      setVideoState(prev => ({ ...prev, isPlaying: true, currentTime: timestamp }));
      // Only host should broadcast PLAY to attendees
      if (activeConfig?.mode === 'GROUP' && hostModeRef.current) {
          p2pService.broadcast({ type: 'SYNC_VIDEO', state: 'PLAY', timestamp: timestamp });
      }
  };
  const handleSyncPause = (timestamp: number) => {
      setVideoState(prev => ({ ...prev, isPlaying: false, currentTime: timestamp }));
      // Only host should broadcast PAUSE to attendees
      if (activeConfig?.mode === 'GROUP' && hostModeRef.current) {
          p2pService.broadcast({ type: 'SYNC_VIDEO', state: 'PAUSE', timestamp: timestamp });
      }
  };
  const handleSyncSeek = (time: number) => {
      setVideoState(prev => ({ ...prev, currentTime: time }));
      if (activeConfig?.mode === 'GROUP') {
          p2pService.broadcast({ type: 'SYNC_VIDEO', state: 'SEEK', timestamp: time });
      }
  };


  const detailedAnalyzePrompt = (timestamp?: number, videoTitle?: string, videoUrl?: string) => {
    return `Please perform a detailed visual analysis of the attached image (or the scene at timestamp ${timestamp || 'N/A'}s).

- Composition & Framing: Describe how the subjects are arranged, use of depth, leading lines, symmetry vs. rule-of-thirds, foreground/midground/background relationships.
- Lighting & Color: Identify dominant colors, contrast levels, direction and quality of light (soft/hard), shadows, reflections and any color grading that shapes mood.
- Camera & Movement: If visible, infer shot type (wide/medium/close), camera angle (low/high/eye-level), and movement (pan/tilt/dolly/handheld). Explain how motion or angle affects narrative emphasis.
- Notable Objects & Subjects: List important objects/people and their spatial relationships and interactions.
- Interpretation & Mood: What emotional tone or storytelling beats does the frame suggest? Any symbolic elements?
- Suggested Discussion Questions: Provide 2 short questions to prompt discussion about the scene.

Provide concise bulleted sections labeled as above, and a short 1–2 line actionable observation or follow-up task at the end.`;
  };

  const handleAnalyzeFrame = async (base64: string | undefined, timestamp?: number) => {
    // If in GROUP mode and I'm a guest, send an analyze request to host
    if (activeConfig?.mode === 'GROUP' && !hostModeRef.current) {
        p2pService.send({ type: 'ANALYZE_REQUEST', base64, timestamp, user: currentUser, videoUrl: activeConfig?.videoUrl });
        return;
    }

    // Host or SOLO will perform analysis
    setAiStatus(AIStatus.ANALYZING);

    const prompt = detailedAnalyzePrompt(timestamp, activeConfig?.videoTitle, activeConfig?.videoUrl);
    const aiResponseText = await chatWithGemini([], prompt, base64, timestamp, activeConfig?.videoUrl, activeConfig?.videoTitle);

    const resultMsg: Message = {
      id: Date.now().toString(),
      userId: 'gemini',
      text: aiResponseText,
      timestamp: Date.now(),
      type: 'analysis',
      relatedTimestamp: timestamp
    };
    setMessages(prev => [...prev, resultMsg]);
    
    if (activeConfig?.mode === 'GROUP') {
        p2pService.broadcast({ type: 'CHAT_MESSAGE', message: resultMsg });
    }

    setAiStatus(AIStatus.IDLE);
  };

  const handleEndSession = async () => {
    if (!isVideoEnded) return;
    if (summaryGeneratedRef.current) return; // avoid duplicates
    summaryGeneratedRef.current = true;

    setAiStatus(AIStatus.GENERATING);
    const history = messages.filter(m => m.userId !== 'system').map(m => ({
      role: m.userId === 'gemini' ? 'model' : 'user',
      content: m.text
    }));
    const topic = activeConfig?.videoTitle || sessionTopic || "the content";
    const summary = await generateSummaryAndQuiz(topic, history);
    const summaryMsg: Message = { id: Date.now().toString(), userId: 'gemini', text: summary, timestamp: Date.now(), type: 'summary' };
    setMessages(prev => [...prev, summaryMsg]);
    
    if (activeConfig?.mode === 'GROUP') {
        p2pService.broadcast({ type: 'CHAT_MESSAGE', message: summaryMsg });
    }
    
    setAiStatus(AIStatus.IDLE);
  };

  const handleCatchUp = async () => {
    setAiStatus(AIStatus.GENERATING);
    const history = messages.filter(m => m.userId !== 'system').map(m => ({
      role: m.userId === 'gemini' ? 'model' : 'user',
      content: m.text
    }));
    const summary = await generateCatchUpSummary(history);
    const catchUpMsg: Message = { id: Date.now().toString(), userId: 'gemini', text: summary, timestamp: Date.now(), type: 'catchup' };
    setMessages(prev => [...prev, catchUpMsg]);
    setAiStatus(AIStatus.IDLE);
  };

  // When the video ends, mark and let the host trigger automatic summary generation
  const handleVideoEnded = async () => {
    setIsVideoEnded(true);
    // Only trigger automatic summary if host or in SOLO mode
    if (summaryGeneratedRef.current) return;
    if (activeConfig?.mode === 'SOLO' || hostModeRef.current) {
      try {
        await handleEndSession();
      } catch (e) {
        console.error('Auto summary generation failed', e);
      }
    }
  };

  // --- VIEW: AUTH ---
  if (appState === AppState.AUTH) {
    return <AuthScreen onLogin={handleLogin} pendingSession={!!pendingJoinConfig} />;
  }

  // --- VIEW: SETUP ---
  if (appState === AppState.SETUP) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#071029] via-[#071235] to-[#0b1220] flex flex-col items-center justify-center p-4 sm:p-6 md:p-8 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgba(99,102,241,0.08),transparent),radial-gradient(circle_at_70%_70%,rgba(67,56,202,0.06),transparent)] z-0 pointer-events-none"></div>
        <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1503264116251-35a269479413?q=80&w=2525&auto=format&fit=crop')] bg-cover opacity-6 mix-blend-overlay z-0 pointer-events-none"></div>
        
        <div className="relative z-10 w-full max-w-4xl bg-[#0B0E14]/80 backdrop-blur-lg border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-4 mb-8 border-b border-slate-800 pb-6 justify-between">
            <div className="flex items-center gap-4">
                <img src={currentUser?.avatar} className="w-12 h-12 rounded-full border-2 border-blue-500" alt="Avatar" />
                <div>
                <h1 className="text-2xl font-bold text-white">Welcome, {currentUser?.name}</h1>
                <p className="text-slate-400 text-sm">Configure your Cine-Mind session</p>
                </div>
            </div>
            {/* DEMO RESET BUTTON */}
            <button onClick={handleResetData} className="text-slate-600 hover:text-red-500 transition-colors" title="Reset Demo Data">
                <Trash2 className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
             {/* LEFT COLUMN: SOURCE */}
             <div className="space-y-6">
                 <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">1. Choose Content Source</h2>
                 
                 <div className="space-y-4">
                    {/* OPTION 1: FILE (RECOMMENDED) */}
                    <div 
                        onClick={() => setSessionInput({...sessionInput, type: 'FILE'})}
                        className={`relative cursor-pointer rounded-2xl border-2 p-5 transition-all group ${sessionInput.type === 'FILE' ? 'bg-blue-900/10 border-blue-500 shadow-[0_0_20px_rgba(37,99,235,0.15)]' : 'bg-slate-900/30 border-slate-700 hover:border-slate-500'}`}
                    >
                        {sessionInput.type === 'FILE' && (
                            <div className="absolute -top-3 left-4 bg-blue-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-lg">
                                RECOMMENDED
                            </div>
                        )}
                        <div className="flex items-start justify-between mb-3">
                            <div className="flex items-center gap-3">
                                <div className={`p-2 rounded-lg ${sessionInput.type === 'FILE' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <Upload className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="font-semibold text-white">Upload Video File</h3>
                                    <p className="text-xs text-slate-400">MP4, WebM, MOV</p>
                                </div>
                            </div>
                            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${sessionInput.type === 'FILE' ? 'border-blue-500' : 'border-slate-600'}`}>
                                {sessionInput.type === 'FILE' && <div className="w-2.5 h-2.5 bg-blue-500 rounded-full" />}
                            </div>
                        </div>
                        
                        {sessionInput.type === 'FILE' && (
                            <div className="mt-4 relative border-2 border-dashed border-blue-500/30 bg-blue-500/5 rounded-xl p-6 text-center hover:bg-blue-500/10 transition-colors">
                                <input 
                                    type="file" 
                                    accept="video/*" 
                                    onChange={(e) => setSessionInput({...sessionInput, file: e.target.files?.[0] || null})}
                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                />
                                <FileVideo className="w-8 h-8 text-blue-400 mx-auto mb-2" />
                                <p className="text-sm font-medium text-blue-200 truncate">
                                    {sessionInput.file ? sessionInput.file.name : "Click to select video"}
                                </p>
                                <p className="text-[10px] text-blue-300/70 mt-1">Full AI Vision Analysis Available</p>
                            </div>
                        )}
                    </div>

                    {/* OPTION 2: URL */}
                    <div 
                        onClick={() => setSessionInput({...sessionInput, type: 'URL'})}
                        className={`cursor-pointer rounded-2xl border-2 p-5 transition-all group ${sessionInput.type === 'URL' ? 'bg-slate-800 border-white/20' : 'bg-slate-900/30 border-slate-700 hover:border-slate-500'}`}
                    >
                        <div className="flex items-start justify-between mb-2">
                            <div className="flex items-center gap-3">
                                <div className={`p-2 rounded-lg ${sessionInput.type === 'URL' ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <Youtube className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="font-semibold text-white">YouTube Link</h3>
                                    <p className="text-xs text-slate-400">May require popup window</p>
                                </div>
                            </div>
                            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${sessionInput.type === 'URL' ? 'border-white' : 'border-slate-600'}`}>
                                {sessionInput.type === 'URL' && <div className="w-2.5 h-2.5 bg-white rounded-full" />}
                            </div>
                        </div>

                        {sessionInput.type === 'URL' && (
                            <div className="mt-3 animate-fade-in">
                                <input 
                                    type="text" 
                                    value={sessionInput.url}
                                    onChange={(e) => setSessionInput({...sessionInput, url: e.target.value})}
                                    className="w-full bg-black/50 border border-slate-600 rounded-lg py-2 px-3 text-sm text-white focus:border-red-500 focus:outline-none placeholder-slate-500"
                                    placeholder="Paste YouTube URL..."
                                />
                            </div>
                        )}
                    </div>
                 </div>
             </div>

             {/* RIGHT COLUMN: DETAILS */}
             <div className="space-y-6 flex flex-col justify-between">
                <div>
                    <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-4">2. Session Details</h2>
                    
                    {/* Topic */}
                    <div className="mb-6">
                        <label className="text-xs font-semibold text-slate-400 mb-2 block">Discussion Topic (Optional)</label>
                        <div className="relative">
                            <Type className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                            <input 
                            type="text" 
                            value={sessionTopic}
                            onChange={(e) => setSessionTopic(e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-xl py-3 pl-10 pr-4 text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all placeholder-slate-600"
                            placeholder="E.g. History of Rome..."
                            />
                        </div>
                    </div>

                    {/* Mode */}
                    <div>
                        <label className="text-xs font-semibold text-slate-400 mb-2 block">Experience Mode</label>
                        <div className="grid grid-cols-2 gap-3">
                            <button 
                                onClick={() => setSessionMode('SOLO')}
                                className={`p-3 rounded-xl border transition-all flex flex-col items-center gap-2 ${sessionMode === 'SOLO' ? 'bg-blue-600/20 border-blue-500' : 'bg-slate-900/50 border-slate-700 hover:bg-slate-800'}`}
                            >
                                <Sparkles className={`w-5 h-5 ${sessionMode === 'SOLO' ? 'text-blue-400' : 'text-slate-500'}`} />
                                <span className="text-sm font-medium">Solo</span>
                            </button>
                            <button 
                                onClick={() => setSessionMode('GROUP')}
                                className={`p-3 rounded-xl border transition-all flex flex-col items-center gap-2 ${sessionMode === 'GROUP' ? 'bg-purple-600/20 border-purple-500' : 'bg-slate-900/50 border-slate-700 hover:bg-slate-800'}`}
                            >
                                <Users className={`w-5 h-5 ${sessionMode === 'GROUP' ? 'text-purple-400' : 'text-slate-500'}`} />
                                <span className="text-sm font-medium">Group</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Unified Start Button */}
                <button 
                    onClick={handleStartSession}
                    disabled={!sessionMode || (sessionInput.type === 'URL' && !sessionInput.url) || (sessionInput.type === 'FILE' && !sessionInput.file) || isLoadingTitle}
                    className="w-full py-4 bg-white text-black font-bold rounded-xl hover:bg-blue-50 hover:scale-[1.01] transition-all flex items-center justify-center gap-2 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:bg-white"
                >
                    {isLoadingTitle ? (
                    <span className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin"></span>
                    ) : (
                    <Play className="w-5 h-5 fill-black" />
                    )}
                    {isLoadingTitle ? "Fetching Info..." : "Start Cine-Mind"}
                </button>
             </div>
          </div>
        </div>
      </div>
    );
  }

  // --- VIEW: WATCHING ---
  return (
    <div className="flex flex-col md:flex-row h-screen w-full bg-gradient-to-br from-[#050510] via-[#071029] to-[#0b1220] text-slate-200 overflow-hidden font-sans selection:bg-blue-500/30">
      <main className="flex-1 flex flex-col h-full relative">
        <header className="h-20 py-3 border-b border-slate-800/50 flex items-center justify-between px-4 sm:px-6 md:px-8 lg:px-12 bg-[#0B0E14]/80 backdrop-blur-md z-10">
          <div className="flex items-center gap-3">
             <div className="p-2 bg-gradient-to-br from-blue-600 to-purple-600 rounded-lg shadow-lg shadow-blue-900/20 cursor-pointer" onClick={() => setAppState(AppState.SETUP)}>
               <Layout className="w-5 h-5 text-white" />
             </div>
             <div>
               <h1 className="text-lg font-bold tracking-tight text-white">Cine-Mind</h1>
               <div className="flex items-center gap-2">
                 <span className="text-[10px] text-slate-400 font-medium uppercase tracking-widest">
                   {activeConfig?.mode} SESSION
                 </span>
                 {activeConfig?.mode === 'GROUP' && (
                    <span className={`flex items-center gap-1 text-[10px] px-1.5 rounded transition-colors ${isP2PConnected ? 'text-green-400 bg-green-900/20' : 'text-yellow-400 bg-yellow-900/20'}`}>
                      <Wifi className={`w-3 h-3 ${isP2PConnected ? '' : 'animate-pulse'}`} />
                      {isP2PConnected ? 'LIVE CONNECTED' : 'CONNECTING...'}
                    </span>
                 )}
                 {activeConfig?.videoTitle && (
                    <span className="text-[10px] text-blue-400 border-l border-slate-700 pl-2 ml-1 flex items-center gap-1 max-w-[200px] truncate" title={activeConfig.videoTitle}>
                       <Type className="w-3 h-3" />
                       {activeConfig.videoTitle}
                    </span>
                 )}
               </div>
             </div>
          </div>
          
          <div className="flex items-center gap-4">
             <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900 border border-slate-700">
                <div className={`w-2 h-2 rounded-full ${aiStatus !== AIStatus.IDLE ? 'bg-purple-500 animate-pulse' : 'bg-slate-500'}`}></div>
                <span className="text-xs font-mono text-slate-400">
                  {aiStatus === AIStatus.ANALYZING ? 'GEMINI WATCHING' : aiStatus === AIStatus.GENERATING ? 'GEMINI THINKING' : 'GEMINI READY'}
                </span>
             </div>
             <button 
               onClick={handleEndSession}
               disabled={!isVideoEnded}
               className="flex items-center gap-2 px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
             >
               <BookOpen className="w-4 h-4" />
               Summary & Quiz
             </button>
             {/* Hidden Reset for Demo purposes */}
             <button onClick={handleResetData} className="opacity-0 hover:opacity-100 p-2 text-red-500" title="Emergency Reset"><Trash2 className="w-4 h-4" /></button>
          </div>
        </header>

        <div className="flex-1 p-6 flex items-center justify-center relative overflow-hidden">
           <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[120%] h-[120%] bg-blue-900/10 blur-[100px] rounded-full -z-10 pointer-events-none"></div>
           <div className={`w-full max-w-5xl ${hostModeRef.current ? 'h-[50vh] sm:h-[60vh] md:h-[68vh]' : 'h-[56vh] sm:h-[66vh] md:h-[78vh]'} flex flex-col justify-center relative z-0`}>
             <VideoPlayer 
               ref={videoPlayerRef}
               videoSrc={activeConfig?.videoUrl || ""}
               aiStatus={aiStatus}
               onAnalyzeFrame={handleAnalyzeFrame}
               onVideoEnd={handleVideoEnded}
               onPlay={handleSyncPlay}
               onPause={handleSyncPause}
               onSeek={handleSyncSeek}
               isGroupMode={activeConfig?.mode === 'GROUP'}
             />

             {/* Global Analyze Button (always visible below the player) */}
             <div className="mt-6 flex items-center justify-center">
               <button
                 onClick={async () => {
                   // Prefer captured frame for native video; fall back to timestamp for URL/YouTube
                   try {
                     if (videoPlayerRef.current) {
                       const frameData = videoPlayerRef.current.captureFrame();
                       if (frameData) {
                         await handleAnalyzeFrame(frameData.base64, frameData.timestamp);
                         return;
                       }
                       const ts = videoPlayerRef.current.getCurrentTime?.();
                       await handleAnalyzeFrame(undefined, ts || undefined);
                     }
                   } catch (e) {
                     console.error('Analyze button error', e);
                   }
                 }}
                 className="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white shadow-lg transition-all"
                 disabled={aiStatus !== AIStatus.IDLE}
               >
                 <ScanEye className="w-4 h-4" />
                 <span className="text-sm font-semibold">{activeConfig?.videoUrl && (activeConfig.videoUrl.includes('youtube') || activeConfig.videoUrl.includes('youtu.be')) ? 'Analyze Timestamp' : 'Analyze Frame'}</span>
               </button>
             </div>
           </div>
        </div>
      </main>

      <aside className="w-full md:w-96 h-full shadow-2xl z-20 md:border-l md:border-slate-800/50 bg-transparent">
        <ChatSidebar 
          messages={messages} 
          users={users}
          currentUserId={currentUser?.id || ''}
          isGroupMode={activeConfig?.mode === 'GROUP'}
          sessionId={activeConfig?.sessionId}
          inviteLink={inviteLink}
          onSendMessage={handleUserMessage}
          onCatchUp={handleCatchUp}
          isTyping={aiStatus !== AIStatus.IDLE}
        />
      </aside>
    </div>
  );
}

// WRAP APP IN ERROR BOUNDARY FOR PRODUCTION STABILITY
export default function App() {
  return (
    <ErrorBoundary>
      <CineMindApp />
    </ErrorBoundary>
  );
}

const AuthScreen = ({ onLogin, pendingSession }: { onLogin: (name: string, avatarId: number, manualSessionId?: string) => void, pendingSession: boolean }) => {
  const [name, setName] = useState('');
  const [avatarId, setAvatarId] = useState(10);
  const [manualSessionId, setManualSessionId] = useState('');
  const [showJoinInput, setShowJoinInput] = useState(false);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#071029] via-[#071235] to-[#0b1220] flex items-center justify-center p-4 sm:p-6 md:p-8 relative overflow-hidden">
       <div className="absolute inset-0 bg-[radial-gradient(circle_at_10%_10%,rgba(99,102,241,0.06),transparent),radial-gradient(circle_at_90%_90%,rgba(139,92,246,0.04),transparent)] z-0 pointer-events-none"></div>
       <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1536440136628-849c177e76a1?q=80&w=2525&auto=format&fit=crop')] bg-cover opacity-6 mix-blend-overlay z-0 pointer-events-none"></div>
       <div className="relative z-10 bg-[#0B0E14]/80 border border-slate-800 p-6 sm:p-8 rounded-3xl shadow-2xl w-full max-w-md backdrop-blur-sm">
          <div className="text-center mb-8">
             <div className="inline-block p-4 bg-blue-600 rounded-2xl mb-4 shadow-lg shadow-blue-500/30">
                <Layout className="w-8 h-8 text-white" />
             </div>
             <h1 className="text-3xl font-bold text-white mb-2">Join Cine-Mind</h1>
             {pendingSession ? (
               <div className="flex items-center justify-center gap-2 text-green-400 bg-green-900/20 py-2 rounded-lg">
                 <AlertCircle className="w-4 h-4" />
                 <span className="text-sm font-medium">You have been invited to a session!</span>
               </div>
             ) : (
               <p className="text-slate-400">Collaborative Learning AI</p>
             )}
          </div>
          <div className="space-y-6">
             <div>
               <label className="text-xs uppercase tracking-wider text-slate-500 font-bold mb-2 block">Your Name</label>
               <input 
                 type="text" 
                 value={name}
                 onChange={(e) => setName(e.target.value)}
                 className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:border-blue-500 focus:outline-none"
                 placeholder="Enter display name"
               />
             </div>
             <div>
               <label className="text-xs uppercase tracking-wider text-slate-500 font-bold mb-2 block">Choose Avatar</label>
               <div className="flex gap-3 justify-center">
                  {[10, 12, 64, 22].map((id) => (
                    <img 
                      key={id} 
                      src={`https://picsum.photos/id/${id}/200`} 
                      className={`w-14 h-14 rounded-full cursor-pointer transition-all border-2 ${avatarId === id ? 'border-blue-500 scale-110' : 'border-transparent opacity-60 hover:opacity-100'}`}
                      onClick={() => setAvatarId(id)}
                    />
                  ))}
               </div>
             </div>
             {!pendingSession && (
                 <div className="pt-2 border-t border-slate-800">
                    <button 
                        onClick={() => setShowJoinInput(!showJoinInput)}
                        className="text-xs text-blue-400 hover:text-blue-300 w-full text-center flex items-center justify-center gap-1"
                    >
                        {showJoinInput ? "Cancel Join" : "Have a Session ID? Join manually"} <ArrowRight className="w-3 h-3" />
                    </button>
                    {showJoinInput && (
                        <div className="mt-2 animate-fade-in">
                            <input 
                                type="text" 
                                value={manualSessionId}
                                onChange={(e) => setManualSessionId(e.target.value)}
                                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:border-blue-500 focus:outline-none text-sm font-mono"
                                placeholder="Paste Session ID here"
                            />
                        </div>
                    )}
                 </div>
             )}
             <button 
               disabled={!name.trim() || (showJoinInput && !manualSessionId.trim())}
               onClick={() => onLogin(name, avatarId, manualSessionId)}
               className="w-full py-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-white font-bold hover:shadow-lg hover:shadow-blue-500/25 transition-all disabled:opacity-50"
             >
               {pendingSession || showJoinInput ? "Join Session" : "Start Experience"} <LogIn className="inline-block w-4 h-4 ml-2" />
             </button>
          </div>
       </div>
    </div>
  )
}