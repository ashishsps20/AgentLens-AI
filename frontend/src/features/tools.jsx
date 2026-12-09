import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Braces, Plus, Trash2, Wrench } from 'lucide-react';
import { tools } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { useWorkspace } from '@/components/session';
import { Alert, Badge, Button, Empty, Header, Json, LinkButton, Load } from '@/components/common';

export function Tools() {
  const registry = useResource('tools', tools.list);
  return (
    <>
      <Header
        title="Tool registry"
        description="Inspect immutable function definitions available to your agents."
      >
        <LinkButton primary to="/tools/new">
          <Plus />
          Register tool
        </LinkButton>
      </Header>
      <Load resource={registry}>
        {(items) =>
          items.length ? (
            <div className="card-grid">
              {items.map((t) => (
                <article className="entity-card" key={t.name}>
                  <div className="row-between">
                    <span className="tile">
                      <Wrench />
                    </span>
                    <Badge value={t.type} />
                  </div>
                  <h2 className="mono">{t.name}</h2>
                  <p>{t.description}</p>
                  <small>
                    {t.type === 'http'
                      ? t.endpointApproved
                        ? 'Approved HTTPS GET' + (t.hasFallback ? ' · fallback configured' : '')
                        : 'Endpoint requires server approval'
                      : t.type === 'mock'
                        ? 'Simulated response'
                        : 'Built-in handler'}{' '}
                    · v{t.version}
                  </small>
                  <Json title="Parameter schema" value={t.parameters} />
                </article>
              ))}
            </div>
          ) : (
            <Empty>No tools registered.</Empty>
          )
        }
      </Load>
    </>
  );
}
function json(text, field) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(field + ' must contain valid JSON.');
  }
}
const newRow = () => ({
  id: crypto.randomUUID(),
  name: '',
  type: 'string',
  description: '',
  required: false,
  minimum: '',
  maximum: '',
});
function parameterSchema(rows) {
  const properties = Object.create(null),
    required = [];
  for (const row of rows) {
    if (
      !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(row.name) ||
      ['__proto__', 'constructor', 'prototype'].includes(row.name)
    )
      throw new Error('Give each parameter a valid identifier.');
    if (Object.hasOwn(properties, row.name)) throw new Error('Parameter names must be unique.');
    const definition = { type: row.type };
    if (row.description.trim()) definition.description = row.description.trim();
    if (row.type === 'number' || row.type === 'integer') {
      for (const key of ['minimum', 'maximum']) if (row[key] !== '') definition[key] = Number(row[key]);
      if (definition.minimum > definition.maximum) throw new Error('Minimum cannot exceed maximum.');
    }
    properties[row.name] = definition;
    if (row.required) required.push(row.name);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}
function SchemaEditor({ rows, setRows }) {
  function update(id, key, value) {
    setRows(rows.map((row) => (row.id === id ? { ...row, [key]: value } : row)));
  }
  return (
    <fieldset>
      <legend>Function parameters</legend>
      {rows.map((row, i) => (
        <div className="parameter" key={row.id}>
          <div className="row-between">
            <strong>Parameter {i + 1}</strong>
            <Button
              aria-label={'Remove parameter ' + (i + 1)}
              onClick={() => setRows(rows.filter((r) => r.id !== row.id))}
            >
              <Trash2 />
            </Button>
          </div>
          <div className="two">
            <label>
              Parameter name
              <input required value={row.name} onChange={(e) => update(row.id, 'name', e.target.value)} />
            </label>
            <label>
              Parameter type
              <select value={row.type} onChange={(e) => update(row.id, 'type', e.target.value)}>
                {['string', 'integer', 'number', 'boolean'].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Parameter description
            <input
              maxLength={300}
              value={row.description}
              onChange={(e) => update(row.id, 'description', e.target.value)}
            />
          </label>
          {['integer', 'number'].includes(row.type) && (
            <div className="two">
              {['minimum', 'maximum'].map((key) => (
                <label key={key}>
                  {key}
                  <input
                    type="number"
                    step="any"
                    value={row[key]}
                    onChange={(e) => update(row.id, key, e.target.value)}
                  />
                </label>
              ))}
            </div>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={row.required}
              onChange={(e) => update(row.id, 'required', e.target.checked)}
            />
            Required
          </label>
        </div>
      ))}
      <Button disabled={rows.length >= 20} onClick={() => setRows([...rows, newRow()])}>
        <Plus />
        Add parameter
      </Button>
    </fieldset>
  );
}
export function CreateTool() {
  const { httpTimeoutMs, toolMaxResultBytes } = useWorkspace();
  const [name, setName] = useState(''),
    [description, describe] = useState('');
  const [type, setType] = useState('mock'),
    [rows, setRows] = useState([]);
  const [response, setResponse] = useState('{}'),
    [endpoint, setEndpoint] = useState('');
  const [path, setPath] = useState('{}'),
    [query, setQuery] = useState('{}');
  const [fallback, setFallback] = useState('');
  const navigate = useNavigate(),
    action = useAction();
  let schema, schemaError;
  try {
    schema = parameterSchema(rows);
  } catch (error) {
    schemaError = error.message;
  }
  function register() {
    if (schemaError) throw new Error(schemaError);
    const fields = { name, description, type, parameterSchema: schema };
    if (type === 'mock') fields.mockResponse = json(response, 'Simulated response');
    else {
      fields.httpConfig = {
        method: 'GET',
        endpoint,
        path: json(path, 'Path mappings'),
        query: json(query, 'Query mappings'),
      };
      if (fallback.trim()) fields.fallbackResponse = json(fallback, 'Fallback response');
    }
    return tools.create(fields);
  }
  return (
    <>
      <Header
        title="Register tool"
        description="Publish an immutable tool definition to the workspace registry."
      />
      <div className="split">
        <form
          className="panel form"
          onSubmit={(e) => {
            e.preventDefault();
            action.submit(register, () => navigate('/tools'));
          }}
        >
          <div className="two">
            <label>
              Tool name
              <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Tool type
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="mock">Mock</option>
                <option value="http">HTTP</option>
              </select>
            </label>
          </div>
          <label>
            Description
            <textarea
              required
              maxLength={1000}
              value={description}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          <SchemaEditor rows={rows} setRows={setRows} />
          {type === 'mock' ? (
            <label>
              Simulated JSON response
              <textarea
                required
                className="editor"
                value={response}
                onChange={(e) => setResponse(e.target.value)}
              />
            </label>
          ) : (
            <>
              <p>
                GET requests require an exact server-approved HTTPS endpoint template. Path placeholders map
                to required parameters. Query keys map to declared parameters.
              </p>
              <p>
                HTTP calls wait up to {httpTimeoutMs.toLocaleString()} ms and read up to{' '}
                {toolMaxResultBytes.toLocaleString()} bytes. The execution deadline can end a call sooner.
              </p>
              <label>
                GET endpoint template
                <input
                  required
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://api.example.com/items/{id}"
                />
              </label>
              <label>
                Path mappings (JSON)
                <textarea className="editor" value={path} onChange={(e) => setPath(e.target.value)} />
              </label>
              <label>
                Query mappings (JSON)
                <textarea className="editor" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label>
                Optional fallback response (JSON)
                <textarea className="editor" value={fallback} onChange={(e) => setFallback(e.target.value)} />
              </label>
              <p>Gemini can use this configured data if the live endpoint fails. Use the same structure as the live response.</p>
            </>
          )}
          <Alert message={action.error} />
          <Button type="submit" variant="primary" disabled={action.busy}>
            Register tool
          </Button>
        </form>
        <section className="panel">
          <h2>
            <Braces />
            Gemini declaration
          </h2>
          {schemaError ? (
            <p>{schemaError}</p>
          ) : (
            <pre>{JSON.stringify({ name, description, parametersJsonSchema: schema }, null, 2)}</pre>
          )}
        </section>
      </div>
    </>
  );
}
