import React, { useState, useEffect, useRef } from 'react';
import { Send, Sparkles, User as UserIcon, Mic, History, MicOff, Activity, Volume2, Square, UserPlus, Copy, Check, Link } from 'lucide-react';
import { Message, User } from '../types';

interface ChatSidebarProps {
  messages: Message[];
  users: User[];
  currentUserId: string;
  isGroupMode: boolean;
  sessionId?: string; // New prop
  inviteLink?: string; // New prop
  onSendMessage: (text: string) => void;
  onCatchUp: () => void;
  isTyping: boolean;
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({ 
  messages, 
  users, 
  currentUserId,
  isGroupMode,
  sessionId,
  inviteLink,
  onSendMessage, 
  onCatchUp,
  isTyping 
}) => {
  const [input, setInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [copiedState, setCopiedState] = useState<'ID' | 'LINK' | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  
  // Speech Recognition Ref
  const recognitionRef = useRef<any>(null);

  const visibleUsers = users; // Show all known users; host will mark online status via p2p sync

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping]);

  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = navigator.language || 'en-US';

      recognitionRef.current.onresult = (event: any) => {
        let finalTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          }
        }
        if (finalTranscript) {
           setInput(prev => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + finalTranscript);
        }
      };

      recognitionRef.current.onerror = (event: any) => {
        if (event.error === 'no-speech') return; 
        console.error("Speech recognition error", event.error);
        setIsListening(false);
      };

      recognitionRef.current.onend = () => {
        if (isListening) setIsListening(false);
      };
    }

    // Cleanup TTS on unmount
    return () => {
        window.speechSynthesis.cancel();
    }
  }, []);

  const toggleMic = async () => {
    if (!recognitionRef.current) {
      // Try to request microphone to ensure permissions and inform user if unsupported
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
        alert('Microphone access granted but Speech Recognition is not supported in this browser.');
      } catch (err) {
        alert('Please allow microphone access in your browser settings.');
      }
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      try {
        recognitionRef.current.start();
        setIsListening(true);
      } catch (e: any) {
        console.error('Speech recognition start error', e);
        if (e.name === 'NotAllowedError' || (e.message && e.message.toLowerCase().includes('permission'))) {
          alert('Microphone permission denied. Please allow microphone access and try again.');
        } else {
          alert('Unable to start speech recognition. Try reloading the page.');
        }
      }
    }
  };

  const handleSpeak = (text: string, id: string) => {
    if (speakingMessageId === id) {
        window.speechSynthesis.cancel();
        setSpeakingMessageId(null);
        return;
    }

    window.speechSynthesis.cancel(); // Stop any previous speech
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.pitch = 1;
    utterance.rate = 1; // Normal speed
    
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);

    setSpeakingMessageId(id);
    window.speechSynthesis.speak(utterance);
  };

  const handleCopy = (text: string | undefined, type: 'ID' | 'LINK') => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedState(type);
    setTimeout(() => setCopiedState(null), 2000);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim()) {
      onSendMessage(input);
      setInput('');
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0B0E14] border-l border-slate-800/50">
      <div className="p-4 border-b border-slate-800/50 bg-[#0B0E14]/50 backdrop-blur-md flex flex-col gap-3">
        <div className="flex justify-between items-center">
          <div>
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
              {isGroupMode ? 'Live Participants' : 'Viewer'}
            </h3>
            <div className="flex -space-x-2 overflow-hidden py-1">
              {visibleUsers.map((user) => (
                <div key={user.id} className="relative group cursor-pointer" title={user.name}>
                  <img
                    className={`inline-block h-8 w-8 rounded-full ring-2 ring-[#0B0E14] object-cover grayscale group-hover:grayscale-0 transition-all ${user.isOnline ? 'opacity-100' : 'opacity-50'}`}
                    src={user.avatar}
                    alt={user.name}
                  />
                  <span className="absolute bottom-0 right-0 block h-2.5 w-2.5 rounded-full ring-2 ring-[#0B0E14] bg-green-400 transform translate-y-1/4 translate-x-1/4"></span>
                </div>
              ))}
            </div>
          </div>
          
          {messages.length > 5 && (
            <button 
              onClick={onCatchUp}
              className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-[10px] text-blue-400 font-medium transition-colors border border-slate-700"
              title="Summarize what I missed"
            >
              <History className="w-3 h-3" />
              Catch Up
            </button>
          )}
        </div>

        {/* Invite Panel for Group Mode */}
        {isGroupMode && sessionId && (
            <div className="bg-blue-900/10 border border-blue-500/30 rounded-xl p-3 animate-fade-in">
                <div className="flex items-center gap-2 mb-2">
                    <UserPlus className="w-3.5 h-3.5 text-blue-400" />
                    <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">Invite Friends</span>
                </div>
                
                <div className="flex gap-2">
                    <div className="flex-1 bg-black/40 rounded-lg p-1.5 flex items-center justify-between border border-slate-800 group hover:border-blue-500/50 transition-colors">
                         <div className="flex items-center gap-2 overflow-hidden">
                             <span className="text-xs font-mono text-slate-500 pl-1">ID:</span>
                             <span className="text-xs font-mono text-slate-200 truncate">{sessionId}</span>
                         </div>
                         <button 
                            onClick={() => handleCopy(sessionId, 'ID')}
                            className="p-1 hover:bg-slate-700 rounded text-slate-400 hover:text-white transition-colors"
                            title="Copy Session ID"
                         >
                            {copiedState === 'ID' ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
                         </button>
                    </div>

                    {inviteLink && inviteLink.startsWith('http') && (
                        <button 
                            onClick={() => handleCopy(inviteLink, 'LINK')}
                            className="bg-blue-600 hover:bg-blue-500 text-white p-2 rounded-lg transition-colors flex items-center justify-center shadow-lg shadow-blue-900/20"
                            title="Copy Full Invite Link"
                        >
                            {copiedState === 'LINK' ? <Check className="w-3.5 h-3.5" /> : <Link className="w-3.5 h-3.5" />}
                        </button>
                    )}
                </div>
            </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((msg) => {
          const isGemini = msg.userId === 'gemini';
          const isSystem = msg.userId === 'system';
          const user = users.find(u => u.id === msg.userId);
          
          if (isSystem) {
             return (
               <div key={msg.id} className="flex justify-center my-2">
                 <span className="text-[10px] text-slate-500 bg-slate-900/50 px-3 py-1 rounded-full">{msg.text}</span>
               </div>
             )
          }

          return (
            <div key={msg.id} className={`flex ${isGemini ? 'justify-start' : 'justify-start'} gap-3 animate-fade-in`}>
              <div className="flex-shrink-0 mt-1">
                {isGemini ? (
                  <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-500 to-pink-500 p-[1px]">
                     <div className="h-full w-full rounded-full bg-black flex items-center justify-center">
                        <Sparkles className="h-4 w-4 text-white" />
                     </div>
                  </div>
                ) : (
                   <img src={user?.avatar || "https://picsum.photos/32/32"} className="h-8 w-8 rounded-full object-cover" alt="User" />
                )}
              </div>

              <div className="flex flex-col max-w-[85%]">
                <span className={`text-[10px] mb-1 font-medium ${isGemini ? 'gemini-gradient-text' : 'text-slate-400'}`}>
                  {isGemini ? 'Gemini 3 Pro' : user?.name || 'Unknown'}
                </span>
                
                <div 
                  className={`p-3 rounded-2xl text-sm leading-relaxed shadow-sm relative group
                    ${isGemini 
                      ? 'bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-700/50 text-slate-100 rounded-tl-none' 
                      : 'bg-slate-800 text-slate-200 rounded-tl-none'}`}
                >
                  {isGemini && (
                    <button 
                        onClick={() => handleSpeak(msg.text, msg.id)}
                        className={`absolute -right-8 top-1 p-1.5 rounded-full transition-all opacity-0 group-hover:opacity-100 ${speakingMessageId === msg.id ? 'opacity-100 bg-blue-500/20 text-blue-400' : 'hover:bg-slate-700 text-slate-500 hover:text-white'}`}
                        title={speakingMessageId === msg.id ? "Stop Speaking" : "Read Aloud"}
                    >
                        {speakingMessageId === msg.id ? <Square className="w-3 h-3 fill-current" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                  )}

                  {msg.type === 'analysis' && (
                    <div className="flex items-center gap-2 mb-2 pb-2 border-b border-slate-700/50">
                      <Sparkles className="w-3 h-3 text-pink-400" />
                      <span className="text-[10px] font-bold text-pink-400 uppercase">Visual Analysis</span>
                    </div>
                  )}
                  {msg.type === 'catchup' && (
                    <div className="flex items-center gap-2 mb-2 pb-2 border-b border-slate-700/50">
                      <History className="w-3 h-3 text-green-400" />
                      <span className="text-[10px] font-bold text-green-400 uppercase">Catch Up Summary</span>
                    </div>
                  )}
                  
                  {msg.text.split('\n').map((line, i) => (
                      <p key={i} className={i > 0 ? "mt-2" : ""}>{line}</p>
                  ))}
                  
                  {msg.relatedTimestamp && (
                    <button className="mt-2 text-[10px] bg-black/20 px-2 py-1 rounded hover:bg-black/40 transition-colors text-blue-400">
                      Jump to {Math.floor(msg.relatedTimestamp / 60)}:{Math.floor(msg.relatedTimestamp % 60).toString().padStart(2, '0')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {isTyping && (
          <div className="flex items-center gap-2 text-slate-500 text-xs ml-11">
            <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce"></span>
            <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce delay-100"></span>
            <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce delay-200"></span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="p-4 bg-[#0B0E14] border-t border-slate-800/50">
        <form onSubmit={handleSubmit} className="relative flex gap-2">
          <div className="relative flex-1">
             <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={isListening ? "Say something..." : "Ask Gemini or chat..."}
                className={`w-full text-slate-200 text-sm rounded-full pl-4 pr-10 py-3 border focus:outline-none transition-all
                  ${isListening ? 'bg-red-900/10 border-red-500/50 ring-1 ring-red-500/30 placeholder-red-300' : 'bg-slate-900/50 border-slate-800 focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/50 placeholder-slate-600'}
                `}
             />
             <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center">
                <button 
                  type="button" 
                  onClick={toggleMic}
                  className={`p-2 transition-all rounded-full flex items-center justify-center ${isListening ? 'bg-red-500 text-white animate-pulse shadow-[0_0_10px_rgba(239,68,68,0.5)]' : 'text-slate-500 hover:text-white hover:bg-slate-800'}`}
                >
                  {isListening ? <Activity className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
             </div>
          </div>
          <button
            type="submit"
            disabled={!input.trim()}
            className="p-3 bg-slate-800 rounded-full text-blue-400 hover:text-white hover:bg-blue-600 disabled:opacity-50 disabled:hover:bg-slate-800 disabled:hover:text-blue-400 transition-all flex-shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};