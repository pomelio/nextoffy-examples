// ElevenLabs' default ("premade") voices, as ElevenLabs describes them
// (December 2026). Every ElevenLabs plan may use them through the API, and
// with eleven_flash_v2_5 each speaks every supported language. The list is
// here rather than fetched because a key made for speech only has no
// `voices_read` permission.

/** @typedef {{id: string, name: string, title: string, gender: "female"|"male"|"neutral", age: "young"|"middle_aged"|"old", accent: string, use: string, description: string}} Voice */

/** @type {Voice[]} */
export const VOICES = [
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", title: "Mature, Reassuring, Confident", gender: "female", age: "young", accent: "American", use: "entertainment_tv", description: "Young adult woman with a confident and warm, mature quality and a reassuring, professional tone." },
  { id: "cgSgspJ2msm6clMCkdW9", name: "Jessica", title: "Playful, Bright, Warm", gender: "female", age: "young", accent: "American", use: "conversational", description: "Young and popular, this playful American female voice is perfect for trendy content." },
  { id: "hpp4J3VqNfWAUOO0d1Us", name: "Bella", title: "Professional, Bright, Warm", gender: "female", age: "middle_aged", accent: "American", use: "informative_educational", description: "Warm, bright and professional, with a polished, narrative quality, crisp diction and a deliberate pace." },
  { id: "XrExE9yKIg1WjnnlVkGX", name: "Matilda", title: "Knowledgable, Professional", gender: "female", age: "middle_aged", accent: "American", use: "informative_educational", description: "A professional woman with a pleasing alto pitch. Suitable for many use cases." },
  { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice", title: "Clear, Engaging Educator", gender: "female", age: "middle_aged", accent: "British", use: "informative_educational", description: "Clear and engaging, friendly woman with a British accent suitable for e-learning." },
  { id: "pFZP5JQG7iQjIQuC4Bku", name: "Lily", title: "Velvety Actress", gender: "female", age: "middle_aged", accent: "British", use: "informative_educational", description: "Velvety British female voice delivers news and narrations with warmth and clarity." },
  { id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura", title: "Enthusiast, Quirky Attitude", gender: "female", age: "young", accent: "American", use: "social_media", description: "This young adult female voice delivers sunny enthusiasm with a quirky attitude." },
  { id: "cjVigY5qzO86Huf0OWal", name: "Eric", title: "Smooth, Trustworthy", gender: "male", age: "middle_aged", accent: "American", use: "conversational", description: "A smooth tenor pitch from a man in his 40s - perfect for agentic use cases." },
  { id: "iP95p4xoKVk53GoZ742B", name: "Chris", title: "Charming, Down-to-Earth", gender: "male", age: "middle_aged", accent: "American", use: "conversational", description: "Natural and real, this down-to-earth voice is great across many use-cases." },
  { id: "CwhRBWXzGAHq8TQ4Fs17", name: "Roger", title: "Laid-Back, Casual, Resonant", gender: "male", age: "middle_aged", accent: "American", use: "conversational", description: "Easy going and perfect for casual conversations." },
  { id: "bIHbv24MWmeRgasZH58o", name: "Will", title: "Relaxed Optimist", gender: "male", age: "young", accent: "American", use: "conversational", description: "Conversational and laid back." },
  { id: "IKne3meq5aSn9XLyUdCD", name: "Charlie", title: "Deep, Confident, Energetic", gender: "male", age: "young", accent: "Australian", use: "conversational", description: "A young Australian male with a confident and energetic voice." },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian", title: "Deep, Resonant and Comforting", gender: "male", age: "middle_aged", accent: "American", use: "social_media", description: "Middle-aged man with a resonant and comforting tone. Great for narrations and advertisements." },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", title: "Warm, Captivating Storyteller", gender: "male", age: "middle_aged", accent: "British", use: "narrative_story", description: "Warm resonance that instantly captivates listeners." },
  { id: "onwK4e9ZLuTAKqWW03F9", name: "Daniel", title: "Steady Broadcaster", gender: "male", age: "middle_aged", accent: "British", use: "informative_educational", description: "A strong voice perfect for delivering a professional broadcast or news story." },
  { id: "pqHfZKP75CvOlQylNhV4", name: "Bill", title: "Wise, Mature, Balanced", gender: "male", age: "old", accent: "American", use: "advertisement", description: "Friendly and comforting voice ready to narrate your stories." },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam", title: "Energetic, Social Media Creator", gender: "male", age: "young", accent: "American", use: "social_media", description: "A young adult with energy and warmth - suitable for reels and shorts." },
  { id: "pNInz6obpgDQGcFmaJgB", name: "Adam", title: "Dominant, Firm", gender: "male", age: "middle_aged", accent: "American", use: "social_media", description: "A bright tenor pitch that immediately cuts through, brash and openly confident." },
  { id: "N2lVS1w4EtoT3dr4eOWO", name: "Callum", title: "Husky Trickster", gender: "male", age: "middle_aged", accent: "American", use: "characters_animation", description: "Deceptively gravelly, yet unsettling edge." },
  { id: "SOYHLrjzK2X1ezoPC6cr", name: "Harry", title: "Fierce Warrior", gender: "male", age: "young", accent: "American", use: "characters_animation", description: "An animated warrior ready to charge forward." },
  { id: "SAz9YHcvj6GT2YYXdXww", name: "River", title: "Relaxed, Neutral, Informative", gender: "neutral", age: "middle_aged", accent: "American", use: "conversational", description: "A relaxed, neutral voice ready for narrations or conversational projects." },
];

/** The voice used when the owner picks none. */
export const DEFAULT_VOICE = "EXAVITQu4vr4xnSDxMaL";

/** A listed voice by id. */
export const voiceById = (id) => VOICES.find((voice) => voice.id === id);

/** A voice id the owner may type (a cloned or library voice on a paid plan). */
export const isVoiceId = (id) => /^[A-Za-z0-9_-]{1,64}$/.test(String(id ?? ""));
