import test from 'node:test'
import assert from 'node:assert/strict'
import { readOpenAPI } from './openapi.mjs'
import { assessCoverage, prepareCoverageDraft } from './coverage.mjs'
import { replaySavedCalls } from './replay-calls.mjs'

const api = paths => ({openapi:'3.1.1',paths})
const string = {type:'string'}
const quantity = maximum => ({type:'integer',minimum:1,maximum})
const flat = (limit=100)=>({type:'object',properties:{item:string,size:quantity(limit)},required:['item']})
const parameter = (name,schema=string)=>({name,in:'query',schema})
const body = schema=>({required:true,content:{'application/json':{schema}}})
const post = (schema=flat())=>({operationId:'orderItems',requestBody:body(schema)})
const order = (schema=flat())=>api({'/orders':{post:post(schema)}})
const read = doc=>{
  const copy=structuredClone(doc)
  const result=readOpenAPI(doc)
  assert.deepEqual(doc,copy)
  assert.equal(result.source,'openapi')
  return result
}
function success(doc){
  const {tools,review,identities}=read(doc)
  assert.deepEqual(review,[])
  assert.equal(tools.length,1)
  assert.deepEqual(Object.keys(identities),[tools[0].name])
  return tools[0]
}
function reviewOnly(doc,reason){
  const result=read(doc)
  assert.deepEqual(result.tools,[])
  assert.deepEqual(result.identities,{})
  assert.ok(result.review.length)
  if(reason)assert.equal(result.review[0].reason,reason)
  assert.ok(result.review.every(({index,reason})=>Number.isSafeInteger(index)&&/^[a-z_]+$/.test(reason)))
}

test('3.0 and 3.1 ignore example values, prose and responses without dropping input rules',()=>{
  for (const v of ['3.0.0','3.0.4','3.1.0','3.1.1']) {
    const d=order()
    d.openapi=v
    const item=d.paths['/orders'].post
    Object.assign(item,{description:'PRIVATE',tags:['PRIVATE'],responses:{'200':{content:{'application/json':{schema:{$ref:'https://example.invalid'}}}}}})
    Object.assign(item.requestBody.content['application/json'].schema.properties.size,{default:15,description:'PRIVATE',example:25,deprecated:false})
    const tool=success(d)
    assert.deepEqual(tool,{name:'orderItems',inputSchema:{...flat(),additionalProperties:true}})
    assert.doesNotMatch(JSON.stringify(tool),/PRIVATE|example|default/)
  }
})

test('a local component chain resolves bodies, primitive properties, descriptions and enum rules',()=>{
  const d=api({'/orders':{post:{operationId:'placeOrder',requestBody:{$ref:'#/components/requestBodies/Add'}}}})
  d.components={
    requestBodies:{Add:body({$ref:'#/components/schemas/Order',description:'PRIVATE'})},
    schemas:{
      Order:{type:'object',additionalProperties:false,properties:{
        code:{$ref:'#/components/schemas/Kind'},size:{$ref:'#/components/schemas/Page/properties/size'}
      }},
      Kind:{$ref:'#/components/schemas/Named%2EKind'},
      'Named.Kind':{type:'string',enum:['red','blue']},Page:flat(12)
    }
  }
  const tool=success(d)
  assert.deepEqual(tool.inputSchema,{type:'object',required:[],additionalProperties:false,properties:{code:{type:'string',enum:['red','blue']},size:quantity(12)}})
  tool.inputSchema.properties.code.enum.pop()
  assert.equal(d.components.schemas['Named.Kind'].enum.length,2)
})

test('parameters honour operation-level overrides and path scope for a declared client',()=>{
  const d=api({'/orders/{id}':{
    parameters:[{$ref:'#/components/parameters/id'},parameter('size',quantity(100))],
    get:{operationId:'getOrder',parameters:[parameter('size',quantity(50)),{...parameter('archived',{type:'boolean'}),required:false,style:'form',explode:true}]}
  }})
  d.components={parameters:{id:{in:'path',required:true,name:'id',style:'simple',schema:string}}}
  assert.deepEqual(success(d).inputSchema,{type:'object',properties:{archived:{type:'boolean'},id:string,size:quantity(50)},required:['id'],additionalProperties:false})
  const a=read(d)
  const op=d.paths['/orders/{id}'].get
  op.parameters.reverse()
  op.parameters.push({...parameter('code'),required:true})
  const b=read(d)
  assert.deepEqual(a.identities,b.identities)
  const r=assessCoverage({before:a,after:b,calls:[]})
  assert.deepEqual(r.gaps,[{tool:'getOrder',field:'code',reason:'required'}])
})

test('identities are separate from tools and detect verb, path and scope movement',()=>{
  const get=api({'/orders':{get:{operationId:'orderItems'}}})
  const d=read(get)
  for (const other of [order(),api({'/orders':{post:{operationId:'orderItems'}}}),api({'/else':{get:{operationId:'orderItems'}}})])
    assert.notEqual(read(other).identities.orderItems,d.identities.orderItems)
  assert.doesNotMatch(JSON.stringify(d.tools),/orders/)
  const old={...order()};old.paths['/orders'].post={operationId:'orderItems'}
  assert.notEqual(read(order()).identities.orderItems,read(old).identities.orderItems)
})

test('path item component in 3.1 supports one declaration without using the network',()=>{
  const d=api({'/orders':{$ref:'#/components/pathItems/List'}})
  d.components={pathItems:{List:{get:{operationId:'getList',parameters:[parameter('limit',quantity(100))]}}}}
  assert.equal(success(d).name,'getList')
  d.openapi='3.0.4'
  reviewOnly(d,'unsupported_reference')
})

test('a lowered maximum is uncovered by an interior example, and a real boundary fixture suppresses a second draft', async()=>{
  const doc=limit=>api({'/PRIVATE-api':{post:post(flat(limit))}})
  const before=read(doc(100)),after=read(doc(40))
  const calls=[{id:'n10',name:'orderItems',arguments:{item:'PRIVATE-value',size:10}}]
  const allow={publicSchemas:true,publicAliases:['orderItems']}
  const data={before,after,calls,allow}
  assert.equal(replaySavedCalls({before,after,calls}).summary.passing,1)
  const {report,draft}=await prepareCoverageDraft(data)
  assert.equal(report.summary.uncovered,1)
  assert.equal(draft.executed,false)
  assert.equal(draft.proposed_arguments.input.changes.length,1)
  assert.doesNotMatch(JSON.stringify({report,draft}),/PRIVATE|identities/)
  calls.push({id:'n75',name:'orderItems',arguments:{item:'PRIVATE-value',size:75}})
  const second=await prepareCoverageDraft(data)
  assert.equal(second.report.summary.covered,1)
  assert.equal(second.draft,null)
  assert.equal(replaySavedCalls({before,after,calls}).summary.regressions,1)
})

test('duplicate IDs drop both copies even when the later copy has unsupported fields',()=>{
  const d=api({'/private':{post:post()},'/orders':{put:post({type:'array'})},'/items':{get:{operationId:'listItems'}}})
  const result=read(d)
  assert.deepEqual(result.tools.map(t=>t.name),['listItems'])
  assert.deepEqual(result.review,[{index:1,reason:'duplicate_operation_id'},{index:2,reason:'duplicate_operation_id'}])
  assert.doesNotMatch(JSON.stringify(result.review),/private|orderItems/)
})

test('missing and unsupported operation ids do not become path-derived aliases',()=>{
  for(const name of [undefined,null,3,'','list customer','___','__proto__','constructor','prototype','x'.repeat(49)]){
    reviewOnly(api({'/private':{get:{operationId:name}}}),'invalid_operation_id')
  }
})

test('rejects empty documents, invalid dialects and version drift',()=>{
  for(const d of [{},null,[],{openapi:'3.1.0'},{...order(),openapi:'3.2.0'},{...order(),openapi:'3.1.x'},api([]),api({}),api({'x-doc':{}}),{...order(),jsonSchemaDialect:'https://example.invalid/other'}])reviewOnly(d)
  const d=read({...order(),webhooks:{newItem:{}}})
  assert.deepEqual(d.review,[{index:0,reason:'unsupported_webhooks'}])
  assert.equal(d.tools.length,1)
})

test('declines unsupported scalar validation rather than reporting incomplete rules as clear',()=>{
  for(const unsupported of [
    {type:'integer',format:'int64'},{type:'array',items:string},{type:'string',pattern:'^ab'},
    {type:'boolean',nullable:true},{type:'string',readOnly:true},{type:'string',writeOnly:true},
    {anyOf:[string,{type:'integer'}]},{type:'object',properties:{}},{type:['string','null']},
    {type:'string',enum:['a','a']},{type:'string',minLength:130},{type:'string',enum:[12]},{type:'integer',minimum:0.1},
    {type:'boolean',const:true},{type:'number',multipleOf:2},{type:'integer',exclusiveMinimum:2},
    {type:'integer',enum:[1,2],minimum:3},{type:'string','x-rule':true},false,null,{}
  ]){
    reviewOnly(order({type:'object',properties:{field:unsupported}}))
  }
  for(const rule of [{required:['id']},{required:['item','item']},{additionalProperties:{}},{maxProperties:1},{oneOf:[]},{not:{}},{if:{}},{properties:[]},{properties:{'__bad':string}},{nullable:true}]){
    reviewOnly(order({...flat(),...rule}))
  }
})

test('path variables require exact, unambiguous declarations',()=>{
  const path={...parameter('id'),in:'path',required:true}
  const op=parameters=>({get:{operationId:'readItem',parameters}})
  for (const p of [[],[parameter('id')],[path,parameter('id')],[{...path,required:false}],[{...path,name:'wrong'}],[path,path]]){
    reviewOnly(api({'/x/{id}':op(p)}))
  }
  reviewOnly(api({'/x':op([path])}))
  reviewOnly(api({'/x/{id}/{id}':op([path])}))
  reviewOnly(api({'/x/{id}':op([path]),'/x/{key}':op([{...path,name:'key'}])}),'ambiguous_path')
  reviewOnly(api({'/x/{id}':{parameters:[path],...op([parameter('id')])}}),'ambiguous_parameter')
})

test('reviews ambiguous media, optional bodies, mixed sources and alternate encodings',()=>{
  for(const change of [
    {requestBody:{...body(flat()),required:false}}, {requestBody:{content:body(flat()).content}},
    {requestBody:{required:true,content:{'application/xml':{schema:flat()}}}},
    {requestBody:{required:true,content:{...body(flat()).content,'text/plain':{schema:string}}}},
    {requestBody:{required:true,content:{'application/json':{schema:flat(),encoding:{}}}}},
    {parameters:[parameter('size')]},{callbacks:{event:{}}}
  ])reviewOnly(api({'/x':{post:{...post(),...change}}}))
  reviewOnly(api({'/x':{get:post()}}))
  for (const change of [{in:'header'},{in:'cookie'},{allowEmptyValue:true},{allowReserved:true},{required:1},{style:'deepObject'},{content:{}},{schema:{type:'array'}}]){
    reviewOnly(api({'/x':{get:{operationId:'getItems',parameters:[{...parameter('sku'),...change}]}}}))
  }
})

test('external, mixed, recursive and unresolved references are never followed',()=>{
  const old=globalThis.fetch
  let requests=0
  globalThis.fetch=()=>{requests++;throw Error('unexpected fetch')}
  try {
    for (const ref of ['https://example.invalid/schema','../definitions.json','#/other','#/components/parameters/P','#/components/schemas/%GG','#/components/schemas/Missing','#/components/schemas/toString','#/components/schemas/Order/example','#/components/schemas/Order/~2']) {
      const d=order({$ref:ref})
      d.components={schemas:{Order:{example:flat()}}}
      reviewOnly(d)
    }
    const ref={$ref:'#/components/schemas/Self'}
    reviewOnly({...order(ref),components:{schemas:{Self:ref}}},'reference_cycle_or_limit')
    reviewOnly({...order({...ref,maxProperties:1}),components:{schemas:{Self:flat()}}},'mixed_reference')
    assert.equal(requests,0)
  } finally { globalThis.fetch=old }
})

test('operation and property limits return explicit review instead of trimming inputs',()=>{
  const many=Object.fromEntries(Array.from({length:513},(_,i)=>['/r'+i,{get:{operationId:'op'+i}}]))
  reviewOnly(api(many),'operation_limit')
  const properties=Object.fromEntries(Array.from({length:19},(_,i)=>['a'+i,string]))
  reviewOnly(order({type:'object',properties}))
})
