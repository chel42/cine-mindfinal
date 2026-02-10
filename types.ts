export interface User {
  id: string;
  name: string;
  avatar: string;
  isOnline: boolean;
  progress: number; // 0-100%
}

export interface Message {
  id: string;
  userId: string; // 'gemini' or user id
  text: string;
  timestamp: number;
  type: 'text' | 'analysis' | 'quiz' | 'summary' | 'catchup';
  relatedTimestamp?: number; // Video timestamp this message relates to
}

export enum AppState {
  AUTH = 'AUTH',   // Login screen
  SETUP = 'SETUP', // Creating session
  WATCHING = 'WATCHING',
}

export enum AIStatus {
  IDLE = 'IDLE',
  ANALYZING = 'ANALYZING', // Analyzing video frame
  GENERATING = 'GENERATING', // Writing text
  ERROR = 'ERROR'
}

export interface SessionConfig {
  sessionId: string;
  mode: 'SOLO' | 'GROUP';
  videoSourceType: 'URL' | 'FILE';
  videoUrl?: string;
  videoTitle?: string; // Innovation: Store the actual title for context
  videoFile?: File;
  inviteLink?: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}