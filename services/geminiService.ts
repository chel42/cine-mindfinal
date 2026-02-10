import { GoogleGenAI, GenerateContentResponse } from "@google/genai";

// Initialize Gemini Client
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

const TEXT_MODEL = "gemini-3-flash-preview"; 
const VISION_MODEL = "gemini-2.5-flash-image"; 
const REASONING_MODEL = "gemini-3-pro-preview"; 

/**
 * Chat with Gemini.
 * INNOVATION: Uses videoTitle for precise context and instructs Gemini to be concise.
 */
export const chatWithGemini = async (
  history: { role: string; content: string }[],
  currentMessage: string,
  contextFrame?: string, // Base64 image
  timestamp?: number,
  videoUrl?: string,
  videoTitle?: string // CRITICAL: The actual name of the video
): Promise<string> => {
  try {
    // 1. VISION MODE: We have a direct frame (Local File)
    if (contextFrame) {
      const cleanBase64 = contextFrame.replace(/^data:image\/(png|jpeg|jpg);base64,/, "");
      
      const promptText = `
        You are Cine-Mind.
        Current Timestamp: ${timestamp || 0} seconds.
        USER SAYS: "${currentMessage}"
        INSTRUCTION: Answer based strictly on the attached image frame. Keep it brief.
      `;

      const response: GenerateContentResponse = await ai.models.generateContent({
        model: VISION_MODEL,
        contents: {
          parts: [
            { inlineData: { mimeType: "image/png", data: cleanBase64 } },
            { text: promptText },
          ],
        },
      });

      return response.text || "I see the frame, but cannot analyze it.";
    } 
    
    // 2. SEMANTIC KNOWLEDGE MODE (YouTube Innovation)
    let systemContext = `
      You are Cine-Mind, an expert video companion.
      
      CRITICAL INSTRUCTION FOR BREVITY:
      - Keep your answers SHORT (maximum 2-3 sentences).
      - Do NOT write long paragraphs.
      - Use bullet points if listing items.
      - Only elaborate if the user explicitly asks for "details" or "more info".
      - Your goal is to be helpful without distracting the user from the video.
    `;

    if (videoUrl && (videoUrl.includes('youtube') || videoUrl.includes('youtu.be'))) {
      systemContext += `
        \nCONTEXT - CURRENT VIDEO:
        Title: "${videoTitle || 'Unknown YouTube Video'}"
        URL: ${videoUrl}
        
        Since you cannot see the pixels, use your internal knowledge about the video titled "${videoTitle}" to answer.
        Assume the user is asking about this specific content.
      `;
    }

    const contextPrompt = `
      ${systemContext}
      
      Conversation History:
      ${history.map(h => `${h.role}: ${h.content}`).join('\n')}
      
      User: ${currentMessage}
    `;

    const response: GenerateContentResponse = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: contextPrompt,
      config: {
        systemInstruction: "You are a concise, helpful video tutor.",
      }
    });

    return response.text || "I'm having trouble connecting to the knowledge base.";

  } catch (error) {
    console.error("Gemini Chat Error:", error);
    return "I'm having trouble processing that request right now.";
  }
};

export const generateSummaryAndQuiz = async (
  topic: string,
  chatHistory: { role: string; content: string }[]
): Promise<string> => {
  try {
    const chatContext = chatHistory.map(h => `${h.role}: ${h.content}`).join('\n');
    
    const prompt = `
      The video session has ended. 
      Topic/Context: "${topic}"
      
      Discussion History:
      ${chatContext}
      
      Task:
      1. Create a very brief summary (3 bullet points).
      2. Create 3 multiple choice questions.
      
      Format as Markdown.
    `;

    const response: GenerateContentResponse = await ai.models.generateContent({
      model: REASONING_MODEL,
      contents: prompt,
    });
    return response.text || "Could not generate summary.";
  } catch (error) {
    return "Error generating summary.";
  }
};

export const generateCatchUpSummary = async (
  chatHistory: { role: string; content: string }[]
): Promise<string> => {
  try {
    const contextPrompt = `
      Summarize the following chat history for a user who just joined late. 
      Keep it extremely brief (max 3 bullets).
      
      History:
      ${chatHistory.map(h => `${h.role}: ${h.content}`).join('\n')}
    `;

    const response: GenerateContentResponse = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: contextPrompt,
    });
    
    return response.text || "Not enough history yet.";
  } catch (error) {
    return "Unable to generate summary.";
  }
};