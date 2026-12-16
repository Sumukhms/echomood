// Moods the backend recommender understands, with how the UI presents them
export const MOODS = [
  { id: "happy", label: "Happy", emoji: "😊" },
  { id: "calm", label: "Calm", emoji: "🌊" },
  { id: "focused", label: "Focus", emoji: "🎯" },
  { id: "energetic", label: "Energetic", emoji: "⚡" },
  { id: "party", label: "Party", emoji: "🎉" },
  { id: "romantic", label: "Romantic", emoji: "💗" },
  { id: "nostalgic", label: "Nostalgic", emoji: "📼" },
  { id: "sad", label: "Sad", emoji: "🌧️" },
  { id: "sleepy", label: "Sleep", emoji: "🌙" },
];

export const getVibeGradient = (mood) => {
  switch (mood?.toLowerCase()) {
    case "happy": return "linear-gradient(135deg, #ea580c 0%, #fcd34d 100%)";
    case "sad": return "linear-gradient(135deg, #1e3a8a 0%, #60a5fa 100%)";
    case "angry": return "linear-gradient(135deg, #7f1d1d 0%, #ef4444 100%)";
    case "calm": return "linear-gradient(135deg, #064e3b 0%, #34d399 100%)";
    case "energetic": return "linear-gradient(135deg, #be185d 0%, #f472b6 100%)";
    case "romantic": return "linear-gradient(135deg, #9f1239 0%, #fb7185 100%)";
    case "nostalgic": return "linear-gradient(135deg, #854d0e 0%, #fbbf24 100%)";
    case "focused": return "linear-gradient(135deg, #4c1d95 0%, #a78bfa 100%)";
    case "party": return "linear-gradient(135deg, #6d28d9 0%, #c084fc 100%)";
    case "sleepy": return "linear-gradient(135deg, #0f172a 0%, #64748b 100%)";
    default: return "linear-gradient(135deg, #52525b 0%, #09090b 100%)";
  }
};
