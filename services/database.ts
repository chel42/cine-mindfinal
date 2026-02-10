import { Message, User, SessionConfig } from '../types';

/**
 * CINE-MIND DATABASE SERVICE
 * 
 * This service acts as the central data store. 
 * Currently backed by LocalStorage for persistence in the browser.
 * 
 * STRUCTURE:
 * - users: Table of user profiles
 * - sessions: Table of active sessions (metadata)
 * - messages: Table of messages linked to session IDs
 */

const DB_KEYS = {
  USERS: 'cinemind_db_users',
  SESSIONS: 'cinemind_db_sessions',
  MESSAGES: 'cinemind_db_messages_v2', // v2 to ensure clean slate if needed
};

// --- USER OPERATIONS ---

export const dbSaveUser = (user: User): void => {
  try {
    const users = dbGetUsers();
    // Update or Add
    const existingIndex = users.findIndex(u => u.id === user.id);
    if (existingIndex >= 0) {
      users[existingIndex] = user;
    } else {
      users.push(user);
    }
    localStorage.setItem(DB_KEYS.USERS, JSON.stringify(users));
  } catch (e) {
    console.error("DB Write Error (User):", e);
  }
};

export const dbGetUsers = (): User[] => {
  try {
    const data = localStorage.getItem(DB_KEYS.USERS);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    return [];
  }
};

export const dbGetUserById = (id: string): User | undefined => {
  return dbGetUsers().find(u => u.id === id);
};

// --- SESSION OPERATIONS ---

export const dbSaveSessionConfig = (config: SessionConfig): void => {
  try {
    const sessions = dbGetSessions();
    const existingIndex = sessions.findIndex(s => s.sessionId === config.sessionId);
    if (existingIndex >= 0) {
      sessions[existingIndex] = config;
    } else {
      sessions.push(config);
    }
    localStorage.setItem(DB_KEYS.SESSIONS, JSON.stringify(sessions));
  } catch (e) {
    console.error("DB Write Error (Session):", e);
  }
};

export const dbGetSessions = (): SessionConfig[] => {
  try {
    const data = localStorage.getItem(DB_KEYS.SESSIONS);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    return [];
  }
};

export const dbGetSessionById = (sessionId: string): SessionConfig | undefined => {
  return dbGetSessions().find(s => s.sessionId === sessionId);
};

// --- MESSAGE OPERATIONS ---

export const dbSaveMessages = (sessionId: string, messages: Message[]): void => {
  try {
    const allMessagesMap = dbGetAllMessagesMap();
    allMessagesMap[sessionId] = messages;
    localStorage.setItem(DB_KEYS.MESSAGES, JSON.stringify(allMessagesMap));
  } catch (e) {
    console.error("DB Write Error (Messages):", e);
  }
};

export const dbGetMessages = (sessionId: string): Message[] => {
  try {
    const allMessagesMap = dbGetAllMessagesMap();
    return allMessagesMap[sessionId] || [];
  } catch (e) {
    return [];
  }
};

// Internal Helper
const dbGetAllMessagesMap = (): Record<string, Message[]> => {
  try {
    const data = localStorage.getItem(DB_KEYS.MESSAGES);
    return data ? JSON.parse(data) : {};
  } catch (e) {
    return {};
  }
};

// --- UTILS ---

export const dbClearAll = () => {
  localStorage.removeItem(DB_KEYS.USERS);
  localStorage.removeItem(DB_KEYS.SESSIONS);
  localStorage.removeItem(DB_KEYS.MESSAGES);
};