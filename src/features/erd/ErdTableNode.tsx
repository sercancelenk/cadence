import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  useReactFlow,
} from '@xyflow/react';
import {
  ERD_COLUMN_TYPES,
  createColumn,
  type ErdColumn,
  type ErdColumnType,
  type ErdTable,
} from '../../lib/erd/erdModel';
import { t, tc } from '../../lib/i18n';

export type ErdTableNodeData = {
  name: string;
  columns: ErdColumn[];
};

export type ErdTableNode = Node<ErdTableNodeData, 'erdTable'>;

export function tableToNode(table: ErdTable): ErdTableNode {
  return {
    id: table.id,
    type: 'erdTable',
    position: { x: table.x, y: table.y },
    data: { name: table.name, columns: table.columns },
  };
}

export function ErdTableNodeView({ id, data, selected }: NodeProps<ErdTableNode>) {
  const { setNodes, setEdges } = useReactFlow();

  const patch = (fn: (d: ErdTableNodeData) => ErdTableNodeData) => {
    setNodes((nodes) =>
      nodes.map((n) => {
        if (n.id !== id || n.type !== 'erdTable') return n;
        return { ...n, data: fn(n.data as ErdTableNodeData) };
      }),
    );
  };

  const removeColumn = (colId: string) => {
    patch((d) => ({
      ...d,
      columns: d.columns.filter((c) => c.id !== colId),
    }));
    setEdges((edges) =>
      edges.filter((e) => e.sourceHandle !== colId && e.targetHandle !== colId),
    );
  };

  return (
    <div className={`erd-table-node${selected ? ' erd-table-node--selected' : ''}`}>
      <div className="erd-table-node__head nodrag nopan">
        <input
          className="erd-table-node__title nokey"
          value={data.name}
          onChange={(e) => patch((d) => ({ ...d, name: e.target.value }))}
          spellCheck={false}
          aria-label={t('Table name')}
        />
      </div>
      <ul className="erd-table-node__cols">
        {data.columns.map((col) => (
          <li key={col.id} className="erd-table-node__col">
            <Handle
              type="target"
              id={col.id}
              position={Position.Left}
              className="erd-table-node__handle erd-table-node__handle--in"
              title={t('Drop a relation here (FK target)')}
            />
            <label className="erd-table-node__pk nodrag nopan" title={t('Primary key')}>
              <input
                type="checkbox"
                className="nokey"
                checked={!!col.pk}
                onChange={(e) =>
                  patch((d) => ({
                    ...d,
                    columns: d.columns.map((c) =>
                      c.id === col.id ? { ...c, pk: e.target.checked || undefined } : c,
                    ),
                  }))
                }
                aria-label={t('{name} primary key', { name: col.name })}
              />
              <span>PK</span>
            </label>
            <input
              className="erd-table-node__name nodrag nopan nokey"
              value={col.name}
              onChange={(e) =>
                patch((d) => ({
                  ...d,
                  columns: d.columns.map((c) =>
                    c.id === col.id ? { ...c, name: e.target.value } : c,
                  ),
                }))
              }
              spellCheck={false}
              aria-label={t('Column name')}
            />
            <select
              className="erd-table-node__type nodrag nopan nokey"
              value={col.type}
              onChange={(e) =>
                patch((d) => ({
                  ...d,
                  columns: d.columns.map((c) =>
                    c.id === col.id ? { ...c, type: e.target.value as ErdColumnType } : c,
                  ),
                }))
              }
              aria-label={t('Column type')}
            >
              {ERD_COLUMN_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="erd-table-node__remove nodrag nopan nokey"
              aria-label={tc('erd', 'Remove {name}', { name: col.name })}
              title={t('Remove column')}
              onClick={() => removeColumn(col.id)}
            >
              ×
            </button>
            <Handle
              type="source"
              id={col.id}
              position={Position.Right}
              className="erd-table-node__handle erd-table-node__handle--out"
              title={t('Drag to another column to create a FK')}
            />
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="erd-table-node__add nodrag nopan nokey"
        onClick={() =>
          patch((d) => ({
            ...d,
            columns: [...d.columns, createColumn({ name: `col_${d.columns.length + 1}` })],
          }))
        }
      >
        {t('+ Column')}
      </button>
    </div>
  );
}
