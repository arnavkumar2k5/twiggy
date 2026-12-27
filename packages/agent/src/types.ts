import type { Allergen, DietaryPreference } from '@twiggy/database';

export interface AgentUserProfile {
  userId: string;
  email: string;
  name: string;
  diet: DietaryPreference;
  allergens: Allergen[];
  city: string;
  budgetInr: number | null;
  deliveryAddress: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  maxSpiceLevel: number | null;
}

export interface ToolTraceEntry {
  toolName: string;
  inputSummary: Record<string, unknown>;
  status: 'success' | 'error';
  resultSummary: string;
  durationMs: number;
  errorCode?: string;
}

export interface PendingConfirmationState {
  confirmationId: string | null;
  totalInr: number | null;
  requiresHighValue: boolean;
  highValueWarned: boolean;
  expiresAt: Date | null;
}

export interface PendingConfirmationSummary {
  required: boolean;
  requiresHighValue: boolean;
  totalInr: number | null;
  expiresAt: string | null;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
  toolTraces?: ToolTraceEntry[] | null;
  createdAt?: Date;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolExecutionResult {
  isError: boolean;
  text: string;
  structuredContent: Record<string, unknown> | null;
}

export interface McpClientAdapter {
  listTools(): Promise<McpToolDescriptor[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolExecutionResult>;
  close(): Promise<void>;
}

export class AgentError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AgentError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface TokenUsage {
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
}

export interface AgentChatResult {
  conversationId: string;
  message: string;
  toolTraces: ToolTraceEntry[];
  pendingConfirmation: PendingConfirmationSummary | null;
  tokenUsage?: TokenUsage;
}

export type AgentStreamEvent =
  | { type: 'start'; conversationId: string }
  | {
      type: 'tool_start';
      id: string;
      toolName: string;
      inputSummary: Record<string, unknown>;
      order: number;
    }
  | {
      type: 'tool_end';
      id: string;
      toolName: string;
      status: 'success' | 'error';
      resultSummary: string;
      durationMs: number;
      errorCode?: string;
      order: number;
    }
  | { type: 'text_delta'; delta: string }
  | {
      type: 'done';
      conversationId: string;
      message: string;
      toolTraces: ToolTraceEntry[];
      pendingConfirmation: PendingConfirmationSummary | null;
    }
  | { type: 'error'; code: string; message: string };
