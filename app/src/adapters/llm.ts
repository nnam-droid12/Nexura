/** Forge LLM extractor: prompt and parsing live in @nexura/core; this only makes the call. */
import { chat } from '@forge/llm';
import {
  EXTRACT_TOOL,
  FallbackExtractor,
  PROMPT_VERSION,
  RulesExtractor,
  buildMessages,
  parseExtraction,
  toolArgsFromChatResponse,
  type ExtractionRequest,
  type ExtractionResult,
  type ExtractorPort,
} from '@nexura/core';
import type { Settings } from '../settings';

export class ForgeLlmExtractor implements ExtractorPort {
  constructor(private readonly model: string) {}
  async extract(req: ExtractionRequest): Promise<ExtractionResult> {
    const res = await chat({
      model: this.model,
      max_completion_tokens: 1000,
      messages: buildMessages(req),
      tools: [EXTRACT_TOOL],
      tool_choice: { type: 'function', function: { name: EXTRACT_TOOL.function.name } },
    } as Parameters<typeof chat>[0]);
    const usage = (res as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
    return {
      mode: 'llm',
      model: this.model,
      promptVersion: PROMPT_VERSION,
      candidates: parseExtraction(toolArgsFromChatResponse(res)),
      ...(usage ? { usage } : {}),
    };
  }
}

/** The extractor for the current settings. LLM failures always degrade to rules, never to silence. */
export function extractorFor(settings: Settings): ExtractorPort {
  if (settings.aiMode === 'rules') return new RulesExtractor();
  return new FallbackExtractor(new ForgeLlmExtractor(settings.model), new RulesExtractor());
}
