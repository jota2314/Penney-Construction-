/** Voices to try. The first is what he started with; then Boston accents from the ElevenLabs library, then ElevenLabs' own picks for natural conversation. */
export const VOICES = [
  { id: "UgBBYS2sOqTuMpoF3BR0", name: "First voice", like: "The one he has had until now" },
  { id: "2vubyVoGjNJ5HPga4SkV", name: "Chris", like: "Boston. Strong accent, quick and dry" },
  { id: "UZvBfqEdvCFLqsBOo9Zr", name: "Jerry", like: "Boston. Natural, easy to talk to" },
  { id: "Kai8v6OYQRPG5WgxvCRF", name: "Straight talker", like: "Boston. Deep, a little rough, no nonsense" },
  { id: "KK9lR299ZtSzsoNAj2Gh", name: "Sports fan", like: "Boston. Thick accent, loud and fast" },
  { id: "1SM7GgM6IMuvQlz2BwM3", name: "Mark", like: "Relaxed and laid back" },
  { id: "vBKc2FfBKJfcZNyEt1n6", name: "Finn", like: "Light and chatty" },
  { id: "dj3G1R1ilKoFKhBnWOzG", name: "Eryn", like: "Friendly and casual" },
  { id: "PT4nqlKZfc06VW1BuClj", name: "Angela", like: "Down to earth" },
  { id: "OYTbf65OHHFELVut7v2H", name: "Hope", like: "Bright and upbeat" },
  { id: "kdmDKE6EkgrWrrykO9Qt", name: "Alexandra", like: "Young and very realistic" },
  { id: "56AoDkrOh6qfVPDXZ7Pt", name: "Cassidy", like: "Lots of energy" },
  { id: "L0Dsvb3SLTyegXwtm47J", name: "Archer", like: "Friendly, British" },
  { id: "HDA9tsk27wYi3uq0fPcK", name: "Stuart", like: "Friendly, Australian" },
] as const;
export const VOICE_KEY = "schedule_calls_voice";
export const voiceOr = (id: string | null | undefined) => VOICES.find((v) => v.id === id) ?? VOICES[0];
