// Offline projection of OpenAPI 3.0 and 3.1 JSON into the flat input checker.
// Scope: declared arguments only. No transport, server, authorisation, response,
// serialisation or runtime checks. Keep identities private. They contain paths.
import { validate } from './check-flat.mjs'

const methods = new Set(['get','post','put','patch','delete','options','head','trace'])
const docs = ['description','summary','example','examples','deprecated']
const annotations = new Set([...docs,'title','default','$comment','externalDocs'])
const alias = x => typeof x === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(x) &&
  !['constructor','prototype','__proto__'].includes(x)
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  [Object.prototype,null].includes(Object.getPrototypeOf(x))
const own = (o,k) => Object.hasOwn(o,k)
const keysOnly = (o,allowed) => object(o) && Object.keys(o).every(k=>allowed.includes(k))
class Review extends Error {}
function requireRule(condition, reason = 'unsupported_schema') {
  if (!condition) throw new Review(reason)
}

// Only dereference named components in the matching collection. JSON Pointer
// lookup never reads inherited keys or resolves URLs, files, examples or defaults.
function resolve(doc, node, group) {
  const seen = new Set()
  while (object(node) && own(node,'$ref')) {
    requireRule(keysOnly(node,['$ref','description','summary']), 'mixed_reference')
    const ref = node.$ref
    requireRule(typeof ref === 'string' && ref.startsWith('#/') && ref.length <= 2048, 'unsupported_reference')
    requireRule(!seen.has(ref) && seen.size < 12, 'reference_cycle_or_limit')
    seen.add(ref)
    let pointer
    try { pointer = decodeURIComponent(ref.slice(2)) }
    catch { throw new Review('invalid_reference') }
    const tokens = pointer.split('/').map(s=>{
      requireRule(!/~(?![01])/.test(s),'invalid_reference')
      return s.replaceAll('~1','/').replaceAll('~0','~')
    })
    const [root,collection,name,...rest] = tokens
    requireRule(root === 'components' && collection === group && !!name && /^[a-zA-Z0-9._-]+$/.test(name),'unsupported_reference')
    requireRule(!rest.length || (group === 'schemas' && rest.length%2 === 0 &&
      rest.every((key,i)=>i%2 ? alias(key) : key === 'properties')), 'unsupported_reference')
    node = doc
    for (const key of tokens) {
      requireRule(object(node) && own(node,key), 'missing_reference')
      node = node[key]
    }
  }
  requireRule(object(node), 'invalid_component')
  return node
}

function schema(doc,value) {
  const raw = resolve(doc,value,'schemas')
  const entries = Object.entries(raw).filter(([key,v])=>{
    if (annotations.has(key)) return false
    if (['nullable','readOnly','writeOnly'].includes(key) && v === false) return false
    return true
  })
  return Object.fromEntries(entries)
}
function scalar(doc,raw) {
  const field = schema(doc,raw)
  requireRule(['string','number','boolean','integer'].includes(field.type))
  if (own(field,'enum')) {
    requireRule(Array.isArray(field.enum) && field.enum.length <= 8)
    field.enum = [...field.enum]
  }
  return field
}
function bodySchema(doc,op,verb) {
  requireRule(['post','put','patch'].includes(verb),'ambiguous_request_body')
  const body = resolve(doc,op.requestBody,'requestBodies')
  requireRule(keysOnly(body,['required','description','content']) && body.required === true, 'unsupported_request_body')
  const type = 'application/json'
  requireRule(keysOnly(body.content,[type]) && own(body.content,type), 'unsupported_media_type')
  const media = body.content[type]
  requireRule(keysOnly(media,['schema','example','examples']) && own(media,'schema'), 'unsupported_media_type')
  const value = schema(doc,media.schema)
  requireRule(keysOnly(value,['type','properties','required','additionalProperties']) && value.type === 'object')
  const s = {properties:{},required:[],additionalProperties:true,...value}
  requireRule(object(s.properties) && Object.keys(s.properties).length <= 18 && Array.isArray(s.required) && s.required.length <= 18)
  s.required = [...s.required].sort()
  s.properties = Object.fromEntries(Object.keys(s.properties).sort().map(k=>[k,scalar(doc,s.properties[k])]))
  return s
}

function parameters(doc,scope) {
  const result = new Map()
  if (!own(scope,'parameters')) return result
  requireRule(Array.isArray(scope.parameters) && scope.parameters.length <= 18,'unsupported_parameters')
  for (const node of scope.parameters) {
    const p = resolve(doc,node,'parameters')
    requireRule(alias(p.name) && (p.in === 'path' || p.in === 'query'), 'unsupported_parameter')
    requireRule(!result.has(p.name), 'duplicate_parameter')
    result.set(p.name,p)
  }
  return result
}

function parameterSchema(doc,params,variables) {
  const required = [], entries = []
  for (const key of [...params.keys()].sort()) {
    const p = params.get(key)
    const path = p.in === 'path'
    requireRule(keysOnly(p,['in','name','schema','required','style','explode','allowReserved','allowEmptyValue',...docs]) &&
      own(p,'schema') && (!own(p,'style') || p.style === (path ? 'simple' : 'form')) &&
      (!own(p,'explode') || typeof p.explode === 'boolean') &&
      (!own(p,'allowEmptyValue') || p.allowEmptyValue === false) &&
      (!own(p,'allowReserved') || p.allowReserved === false) &&
      (!own(p,'required') || typeof p.required === 'boolean'), 'unsupported_parameter')
    requireRule(path === variables.includes(key) && (!path || p.required === true), 'path_parameter_mismatch')
    if (p.required) required.push(key)
    entries.push([key,scalar(doc,p.schema)])
  }
  requireRule(variables.every(key=>params.has(key)), 'path_parameter_mismatch')
  // A closed argument list models the declared client interface only. A server
  // might independently tolerate a removed or undeclared query parameter.
  return {type:'object',properties:Object.fromEntries(entries),required,additionalProperties:false}
}

function extract(doc,{op,verb,path,item}) {
  requireRule(Object.keys(op).every(k=>k.startsWith('x-') ||
    [...docs,'tags','operationId','externalDocs','parameters','requestBody','responses','servers','security'].includes(k)),
    'unsupported_operation')
  const params = parameters(doc,item)
  for (const [name,p] of parameters(doc,op)) {
    // The operation's definition overrides the path's by (name, location).
    requireRule(!params.has(name) || params.get(name).in === p.in, 'ambiguous_parameter')
    params.set(name,p)
  }
  const variables = [...path.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]).sort()
  requireRule(!/[{}]/.test(path.replace(/\{[^{}]+\}/g,'')) && variables.every(alias) &&
    new Set(variables).size === variables.length, 'invalid_path_template')
  const body = own(op,'requestBody')
  requireRule(!body || (!params.size && !variables.length), 'mixed_body_and_parameters')
  const inputSchema = body ? bodySchema(doc,op,verb) : parameterSchema(doc,params,variables)
  const tool = {name:op.operationId,inputSchema}
  try { validate(tool) } catch { throw new Review('unsupported_schema') }
  // Query fields can be added or removed. Path variables and the operation
  // must still identify the same input before and after the release.
  return {tool,identity:JSON.stringify([verb,path,body?'json':'parameters',variables])}
}

function project(doc) {
  const tools = [], review = [], pairs = [], work = []
  const counts = new Map(), templates = new Map()
  const note = (index,reason)=>review.push({index,reason})
  requireRule(object(doc) && typeof doc.openapi === 'string' && /^3\.(0|1)\.(0|[1-9]\d*)$/.test(doc.openapi),
    'unsupported_openapi_version')
  requireRule(object(doc.paths), 'missing_paths')
  requireRule(!own(doc,'jsonSchemaDialect') || doc.jsonSchemaDialect === 'https://spec.openapis.org/oas/3.1/dialect/base',
    'unsupported_dialect')
  if (own(doc,'webhooks')) note(0,'unsupported_webhooks')
  const paths = Object.keys(doc.paths).filter(k=>!k.startsWith('x-'))
  requireRule(paths.length <= 512, 'operation_limit')
  for (const path of paths) {
    const template = path.replace(/\{[^{}]+\}/g,'{}')
    templates.set(template,(templates.get(template)??0)+1)
    try {
      requireRule(path.length <= 2048 && /^\/[^\s?#]*$/.test(path), 'invalid_path')
      const raw = doc.paths[path]
      if (object(raw) && own(raw,'$ref')) requireRule(doc.openapi.startsWith('3.1.'),'unsupported_reference')
      const item = resolve(doc,raw,'pathItems')
      const verbs = Object.keys(item).filter(k=>methods.has(k))
      requireRule(verbs.length > 0 && Object.keys(item).every(k=>methods.has(k) || k.startsWith('x-') ||
        ['parameters','summary','description','servers'].includes(k)), 'unsupported_path_item')
      for (const verb of verbs) {
        const op = item[verb]
        if (object(op) && alias(op.operationId)) counts.set(op.operationId,(counts.get(op.operationId)??0)+1)
        work.push({op,verb,path,item,template})
      }
    } catch (e) {
      if (!(e instanceof Review)) throw e
      work.push({error:e.message})
    }
    requireRule(work.length<=512,'operation_limit')
  }
  if (!work.length) note(0,'no_operations')
  for (const [i,candidate] of work.entries()) {
    try {
      if (candidate.error) throw new Review(candidate.error)
      const {op,template} = candidate
      requireRule(templates.get(template)===1,'ambiguous_path')
      requireRule(object(op) && own(op,'operationId') && alias(op.operationId),'invalid_operation_id')
      requireRule(counts.get(op.operationId)===1,'duplicate_operation_id')
      const {tool,identity} = extract(doc,candidate)
      tools.push(tool)
      pairs.push([tool.name,identity])
    } catch (e) {
      if (!(e instanceof Review)) throw e
      note(i+1,e.message)
    }
  }
  return {source:'openapi',tools,review,identities:Object.fromEntries(pairs)}
}

// The caller supplies parsed JSON and handles comparisons between documents.
// Index zero identifies a document-level issue. Operation indexes start at one.
export function readOpenAPI(doc) {
  try { return project(doc) }
  catch (e) {
    return {source:'openapi',tools:[],review:[{index:0,reason:e instanceof Review?e.message:'invalid_document'}],identities:{}}
  }
}
