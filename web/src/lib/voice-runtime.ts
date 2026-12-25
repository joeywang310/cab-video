import path from 'node:path'

// Next and the standalone render scripts both run from web/.
export const voiceRoot = path.resolve('../voice')
export const voicePython = path.join(voiceRoot, '.venv/bin/python')
export const voiceScript = path.join(voiceRoot, 'narrate.py')
