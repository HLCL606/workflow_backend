import { graphSchema, type Graph } from './graph.schemas.js';

export const defaultGraph: Graph = graphSchema.parse({
  nodes: [
    {
      id: 'start-1',
      type: 'start',
      position: { x: 80, y: 120 },
      data: { title: '开始' },
    },
  ],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
});
