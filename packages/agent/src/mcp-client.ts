import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  AgentError,
  type McpClientAdapter,
  type McpToolDescriptor,
  type McpToolExecutionResult,
} from './types.js';

export interface ConnectMcpOptions {
  mcpServerUrl: string;
  bearerToken: string;
}

export async function connectToTwiggyMcp(options: ConnectMcpOptions): Promise<McpClientAdapter> {
  if (!options.bearerToken || options.bearerToken.trim().length === 0) {
    throw new AgentError(401, 'UNAUTHORIZED', 'Missing Bearer token for MCP connection.');
  }

  let url: URL;
  try {
    url = new URL(options.mcpServerUrl);
  } catch {
    throw new AgentError(500, 'INVALID_MCP_CONFIG', 'Configured MCP_SERVER_URL is invalid.');
  }

  const client = new Client({
    name: 'twiggy-genie-agent',
    version: '0.4.0',
  });

  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
      },
    },
  });

  try {
    await client.connect(transport);
  } catch {
    throw new AgentError(
      502,
      'MCP_CONNECTION_FAILED',
      'Unable to connect to the Twiggy MCP server. Please try again shortly.',
    );
  }

  return {
    async listTools(): Promise<McpToolDescriptor[]> {
      try {
        const response = await client.listTools();
        return response.tools.map((tool) => ({
          name: tool.name,
          description: tool.description ?? '',
          inputSchema: (tool.inputSchema ?? { type: 'object', properties: {} }) as Record<
            string,
            unknown
          >,
        }));
      } catch {
        throw new AgentError(
          502,
          'MCP_DISCOVERY_FAILED',
          'Failed to discover tools from the MCP server.',
        );
      }
    },

    async callTool(name: string, args: Record<string, unknown>): Promise<McpToolExecutionResult> {
      try {
        const raw = (await client.callTool({ name, arguments: args })) as {
          isError?: boolean;
          content?: Array<{ type: string; text?: string }>;
          structuredContent?: Record<string, unknown>;
        };
        const text = (raw.content ?? [])
          .filter((c) => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('\n');

        return {
          isError: Boolean(raw.isError),
          text,
          structuredContent: raw.structuredContent ?? null,
        };
      } catch {
        throw new AgentError(
          502,
          'MCP_TOOL_EXECUTION_FAILED',
          `Failed to communicate with the MCP server while executing "${name}".`,
        );
      }
    },

    async close(): Promise<void> {
      try {
        await client.close();
      } catch {
        // Ignore close errors during cleanup.
      }
    },
  };
}
