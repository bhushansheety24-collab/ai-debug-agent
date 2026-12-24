import { END, START, StateGraph } from '@langchain/langgraph';
import type { OpenRouterService } from '../services/openrouter.service.js';
import { createAiOrchestratorNode } from './ai-orchestrator.node.js';
import { DebuggingState } from './debugging.state.js';
import { validateResponseNode } from './validate-response.node.js';

/**
 * START -> aiOrchestrator -> validateResponse -> END
 *
 * To add an agent, write a node that takes the state and returns an update, add
 * the fields it needs to DebuggingState, and connect it here.
 */
export function createDebuggingGraph(openRouter: OpenRouterService) {
  return new StateGraph(DebuggingState)
    .addNode('aiOrchestrator', createAiOrchestratorNode(openRouter))
    .addNode('validateResponse', validateResponseNode)
    .addEdge(START, 'aiOrchestrator')
    .addEdge('aiOrchestrator', 'validateResponse')
    .addEdge('validateResponse', END)
    .compile();
}
