import React, { useRef, useState, useImperativeHandle, forwardRef, useEffect } from 'react';
import { Play, Pause, Volume2, Maximize, ScanEye } from 'lucide-react';
import { AIStatus } from '../types';

interface VideoPlayerProps {
  videoSrc: string;
  aiStatus: AIStatus;
  onAnalyzeFrame?: (base64: string | undefined, timestamp?: number) => void;
  onVideoEnd?: () => void;
  // Sync Hooks
  onPlay?: (timestamp: number) => void;
  onPause?: (timestamp: number) => void;
  onSeek?: (time: number) => void;
  // Host info
  isHost?: boolean;
  hostPlaying?: boolean;
  hostTime?: number;
  // Group mode (host authoritative playback)
  isGroupMode?: boolean;
}

export interface VideoPlayerHandle {
  captureFrame: () => { base64: string; timestamp: number } | null;
  seekTo: (time: number) => void;
  play: () => void;
  pause: () => void;
  getCurrentTime: () => number | null;
}

const getYouTubeId = (url: string): string | null => {
  if (!url) return null;
  const regExp = /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?))\??v?=?([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[7].length === 11) ? match[7] : null;
};

export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(({ 
  videoSrc, 
  aiStatus, 
  onAnalyzeFrame,
  onVideoEnd,
  onPlay,
  onPause,
  onSeek,
  // Host info passed from parent
  isHost,
  hostPlaying,
  hostTime,
  isGroupMode
}, ref) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [youtubeId, setYoutubeId] = useState<string | null>(null);
  const [youtubeCurrentTime, setYoutubeCurrentTime] = useState(0);

  useEffect(() => {
    const id = getYouTubeId(videoSrc);
    setYoutubeId(id);
    setIsPlaying(false);
    setProgress(0);
    setYoutubeCurrentTime(0);
  }, [videoSrc]);

  // Listen for messages from YouTube iframe (infoDelivery contains currentTime)
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (!event.data) return;
      let data = event.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch(e) { return; }
      }
      if (data && data.info && typeof data.info.currentTime === 'number') {
        setYoutubeCurrentTime(data.info.currentTime);
      }
      if (data && data.info && typeof data.info.playerState === 'number') {
        // playerState 1 = playing, 2 = paused
        setIsPlaying(data.info.playerState === 1);
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // Utility to post commands to YouTube iframe
  const postYoutubeCommand = (func: string, args: any[] = []) => {
    const payload = JSON.stringify({ event: 'command', func, args });
    try {
      iframeRef.current?.contentWindow?.postMessage(payload, '*');
    } catch (e) {
      console.warn('YT postMessage failed', e);
    }
  };

  useImperativeHandle(ref, () => ({
    captureFrame: () => {
      // For YouTube, we return null. App.tsx will handle this by sending a timestamp request instead.
      if (youtubeId) return null;
      
      if (videoRef.current && canvasRef.current) {
        const ctx = canvasRef.current.getContext('2d');
        if (ctx) {
          canvasRef.current.width = videoRef.current.videoWidth;
          canvasRef.current.height = videoRef.current.videoHeight;
          ctx.drawImage(videoRef.current, 0, 0, canvasRef.current.width, canvasRef.current.height);
          return {
            base64: canvasRef.current.toDataURL('image/png'),
            timestamp: videoRef.current.currentTime
          };
        }
      }
      return null;
    },
    seekTo: (time: number) => {
       if (youtubeId) {
         postYoutubeCommand('seekTo', [time, true]);
       } else if (videoRef.current) videoRef.current.currentTime = time;
    },
    play: () => {
        if (youtubeId) {
          // Ask iframe to play
          postYoutubeCommand('playVideo');
          setIsPlaying(true);
        } else if (videoRef.current) {
            videoRef.current.play().catch(e => console.log("Auto-play prevented", e));
            setIsPlaying(true);
        }
    },
    pause: () => {
        if (youtubeId) {
          postYoutubeCommand('pauseVideo');
          setIsPlaying(false);
        } else if (videoRef.current) {
            videoRef.current.pause();
            setIsPlaying(false);
        }
    },
    // Return current playback time for both native and YouTube
    getCurrentTime: () => {
      if (youtubeId) return youtubeCurrentTime || 0;
      return videoRef.current ? videoRef.current.currentTime : null;
    }
  }));

  const [guestNotice, setGuestNotice] = useState<string | null>(null);

  const togglePlay = () => {
    // If in group mode and not host, guests cannot initiate play/pause
    if (isGroupMode && !isHost) {
      setGuestNotice('Waiting for the host to control playback.');
      setTimeout(() => setGuestNotice(null), 2500);
      return;
    }

    if (youtubeId) {
      if (isPlaying) {
        postYoutubeCommand('pauseVideo');
        if (isHost && onPause) onPause(youtubeCurrentTime);
        setIsPlaying(false);
      } else {
        postYoutubeCommand('playVideo');
        if (isHost && onPlay) onPlay(youtubeCurrentTime);
        setIsPlaying(true);
      }
      return;
    }

    if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
        if(onPause && isHost) onPause(videoRef.current.currentTime);
      } else {
        videoRef.current.play();
        if(onPlay && isHost) onPlay(videoRef.current.currentTime);
      }
      setIsPlaying(!isPlaying);
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      const curr = videoRef.current.currentTime;
      const dur = videoRef.current.duration;
      setCurrentTime(curr);
      setDuration(dur);
      setProgress((curr / dur) * 100);
      if (curr >= dur && dur > 0 && onVideoEnd) onVideoEnd();
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
     if(youtubeId || !videoRef.current) return;
     const rect = e.currentTarget.getBoundingClientRect();
     const x = e.clientX - rect.left;
     const pct = x / rect.width;
     const newTime = pct * videoRef.current.duration;
     videoRef.current.currentTime = newTime;
     if(onSeek) onSeek(newTime);
  };

  const handleManualCapture = () => {
    if (youtubeId) return;
    if (videoRef.current && canvasRef.current && onAnalyzeFrame) {
      videoRef.current.pause();
      setIsPlaying(false);
      const ctx = canvasRef.current.getContext('2d');
      if (ctx) {
        canvasRef.current.width = videoRef.current.videoWidth;
        canvasRef.current.height = videoRef.current.videoHeight;
        ctx.drawImage(videoRef.current, 0, 0, canvasRef.current.width, canvasRef.current.height);
        onAnalyzeFrame(canvasRef.current.toDataURL('image/png'), videoRef.current.currentTime);
      }
    }
  };

  const formatTime = (time: number) => {
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  };

  return (
    <div className={`relative group rounded-2xl overflow-hidden bg-black shadow-2xl gemini-border w-full h-full ${aiStatus === AIStatus.ANALYZING ? 'active' : ''}`}>
      <canvas ref={canvasRef} className="hidden" />

      {youtubeId ? (
        <div className="w-full h-full bg-black relative flex flex-col items-center justify-center">
          <iframe 
            ref={iframeRef}
            width="100%" 
            height="100%" 
            src={`https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=0&enablejsapi=1&modestbranding=1&rel=0&playsinline=1&origin=${encodeURIComponent(window.location.origin)}`}
            title="YouTube video player" 
            frameBorder="0" 
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" 
            referrerPolicy="strict-origin-when-cross-origin" 
            allowFullScreen
            className="absolute inset-0"
          />

          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 flex gap-3 z-30">
            {(!isHost && hostPlaying && !isPlaying) ? (
              <button
                onClick={() => {
                  // User gesture to follow host: seek to host time and play locally (user initiated)
                  if (typeof hostTime === 'number') {
                    // Seek and play
                    postYoutubeCommand('seekTo', [hostTime, true]);
                    postYoutubeCommand('playVideo');
                    setIsPlaying(true);
                  }
                }}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-green-600 hover:bg-green-500 text-white shadow-lg transition-all hover:scale-105"
              >
                <Play className="w-4 h-4" />
                <span className="text-sm font-semibold">Follow Host</span>
              </button>
            ) : null}

            {guestNotice && (
              <div className="ml-2 bg-black/60 text-white text-xs px-3 py-2 rounded-md shadow-sm">{guestNotice}</div>
            )}
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            src={videoSrc}
            className="w-full h-full object-contain bg-black cursor-pointer"
            onClick={togglePlay}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => onVideoEnd && onVideoEnd()}
            crossOrigin="anonymous"
          />
          
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300 opacity-0 group-hover:opacity-100 z-10">
            {!isPlaying && (
              <div className={`bg-white/10 backdrop-blur-md p-4 rounded-full border border-white/10 ${isGroupMode && !isHost ? 'opacity-60 cursor-not-allowed' : ''}`}>
                <button onClick={togglePlay} disabled={isGroupMode && !isHost} className="p-1">
                  <Play className="w-8 h-8 text-white fill-white" />
                </button>
              </div>
            )}
          </div>

          <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-4 pt-12 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
            <div className="w-full bg-slate-700/50 h-1.5 rounded-full mb-4 cursor-pointer relative group/progress" onClick={handleSeek}>
              <div className="bg-gradient-to-r from-blue-500 via-purple-500 to-pink-500 h-full rounded-full relative" style={{ width: `${progress}%` }}></div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4 text-white">
                <button onClick={togglePlay} className="hover:text-blue-400 transition-colors">
                  {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                </button>
                <span className="text-xs font-mono text-slate-300">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              </div>
              <div className="flex items-center gap-4 text-white">
                <Volume2 className="w-5 h-5 hover:text-blue-400 cursor-pointer transition-colors" />
                <Maximize className="w-5 h-5 hover:text-blue-400 cursor-pointer transition-colors" />
              </div>
            </div>
          </div>
        </>
      )}

      {/* External Analyze Button (outside video frame) */}
      <div className="mt-4 flex items-center justify-center z-10">
        <button
          onClick={() => {
            if (youtubeId) {
              if (onAnalyzeFrame) onAnalyzeFrame(undefined, youtubeCurrentTime);
            } else {
              handleManualCapture();
            }
          }}
          className="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white shadow-lg transition-all"
          disabled={aiStatus !== AIStatus.IDLE}
        >
          <ScanEye className="w-4 h-4" />
          <span className="text-sm font-semibold">{youtubeId ? 'Analyze Timestamp' : 'Analyze Frame'}</span>
        </button>
      </div>

      {/* AI Analyzing Overlay */}
      {aiStatus === AIStatus.ANALYZING && (
        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm flex flex-col items-center justify-center z-20 pointer-events-none">
          <div className="relative">
            <div className="absolute inset-0 bg-blue-500 blur-xl opacity-20 animate-pulse"></div>
            <svg className="w-16 h-16 text-blue-400 animate-pulse relative z-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <span className="mt-4 text-blue-200 font-medium tracking-widest text-sm uppercase">Gemini Vision Processing</span>
        </div>
      )}


    </div>
  );
});

VideoPlayer.displayName = "VideoPlayer";