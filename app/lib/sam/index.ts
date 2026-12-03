// Public entry for Sam. The chat route and the tester's eval scripts import from here.
export { askSam, prepareMessages, uaeNow, collectTurn, composeReply, dropDuplicateParagraphs, moveLeadInLast, SamInputError, SamConfigError } from "./askSam.ts";
export { checkProducts, quoteDelivery, daysSinceDelivery } from "./tools.ts";
export type { ChatMessage, SamResult, ToolCall, Usage, Guard } from "./askSam.ts";
export { SAM_MODEL } from "./config.ts";
export {
  HANDOFF_EN,
  HANDOFF_AR,
  ORDER_LINE_EN,
  ORDER_LINE_AR,
  SAFE_REFUSAL,
  SAFE_REFUSAL_AR,
  CONTACT_URL,
  SUPPORT_EMAIL,
  detectLanguage,
  removeContactSentences,
} from "./handoff.ts";
export { maskSensitive, luhnOk } from "./mask.ts";
export { searchStoreDocs, isInsideDocs, DOC_TOPICS } from "./docs.ts";
export { leaksPrompt, namesInternals, stripHtmlComments } from "./prompt.ts";
export { removeForeignLinks, isPromptRequest } from "./guards.ts";
