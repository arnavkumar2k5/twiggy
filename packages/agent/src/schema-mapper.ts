import { Type, type FunctionDeclaration, type Schema } from '@google/genai';
import type { McpToolDescriptor } from './types.js';

function mapJsonSchemaType(jsonType: unknown): Type {
  switch (jsonType) {
    case 'string':
      return Type.STRING;
    case 'number':
      return Type.NUMBER;
    case 'integer':
      return Type.INTEGER;
    case 'boolean':
      return Type.BOOLEAN;
    case 'array':
      return Type.ARRAY;
    case 'object':
    default:
      return Type.OBJECT;
  }
}

function convertSchemaNode(node: unknown): Schema {
  if (!node || typeof node !== 'object') {
    return { type: Type.STRING };
  }
  const obj = node as Record<string, unknown>;
  const type = mapJsonSchemaType(obj.type);
  const schema: Schema = { type };

  if (typeof obj.description === 'string') {
    schema.description = obj.description;
  }

  if (typeof obj.pattern === 'string') {
    schema.pattern = obj.pattern;
  }

  if (typeof obj.minLength === 'number' && Number.isFinite(obj.minLength)) {
    schema.minLength = String(obj.minLength);
  }

  if (typeof obj.maxLength === 'number' && Number.isFinite(obj.maxLength)) {
    schema.maxLength = String(obj.maxLength);
  }

  if (typeof obj.minimum === 'number' && Number.isFinite(obj.minimum)) {
    schema.minimum = obj.minimum;
  }

  if (typeof obj.maximum === 'number' && Number.isFinite(obj.maximum)) {
    schema.maximum = obj.maximum;
  }

  if (Array.isArray(obj.enum) && obj.enum.every((v) => typeof v === 'string')) {
    schema.enum = obj.enum;
  }

  if (type === Type.OBJECT && obj.properties && typeof obj.properties === 'object') {
    const properties: Record<string, Schema> = {};
    for (const [key, propNode] of Object.entries(obj.properties as Record<string, unknown>)) {
      properties[key] = convertSchemaNode(propNode);
    }
    schema.properties = properties;

    if (Array.isArray(obj.required) && obj.required.every((v) => typeof v === 'string')) {
      schema.required = obj.required;
    }
  }

  if (type === Type.ARRAY && obj.items) {
    schema.items = convertSchemaNode(obj.items);
  }

  return schema;
}

/**
 * Dynamically converts MCP tools discovered via `listTools()` into Gemini
 * `FunctionDeclaration` definitions without hardcoding duplicate tool specs.
 */
export function mapMcpToolsToGeminiDeclarations(
  tools: readonly McpToolDescriptor[],
): FunctionDeclaration[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: convertSchemaNode(tool.inputSchema),
  }));
}
