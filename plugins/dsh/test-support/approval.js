import { mediaTools as tools } from '../media.js'

// Protocol fixtures simulate a positive decision after inspecting the payload.
export function mediaTools(call, inventory, save, store) {
  return tools(call, inventory, save, store, async ({ questions: [q] }) => ({
    answers: [{ id: q.id, selected: [q.intent.approve] }],
  }))
}
