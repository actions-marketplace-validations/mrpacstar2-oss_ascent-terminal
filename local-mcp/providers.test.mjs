import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readProvider} from './providers.mjs'
import {assessCoverage} from './coverage.mjs'

const descriptor={
  type:'object',
  properties:{
    page:{type:'integer',minimum:1,maximum:100},
    market:{type:'string',enum:['gb','ca']},
    search:{type:'string',minLength:1,maxLength:20},
    pinned:{type:'boolean'}
  },required:['page','market','search','pinned'],additionalProperties:false
}
const tool={name:'search_catalogue',inputSchema:descriptor}
const chat={type:'function',function:{name:tool.name,parameters:descriptor,strict:true}}
const responses={type:'function',name:tool.name,parameters:descriptor,strict:true}
const anthropic={name:tool.name,input_schema:descriptor}
const gemini={name:tool.name,parameters:{
  type:'OBJECT',propertyOrdering:['page','search','market','pinned'],properties:{
    page:{type:'INTEGER',minimum:1,maximum:100},
    market:{type:'STRING',enum:['gb','ca'],format:'enum'},
    search:{type:'STRING',minLength:'1',maxLength:'20',nullable:false},
    pinned:{type:'BOOLEAN'}
  },required:descriptor.required,additionalProperties:false
}}
const fixtures=[
  ['mcp',{jsonrpc:'2.0',id:'public',result:{tools:[tool],_meta:{discard:'annotation'}}}],
  ['mcp',{tools:[tool]}],['mcp',[tool]],
  ['openai',{tools:[chat]}],['openai',[responses]],
  ['anthropic',{tools:[{...anthropic,type:'custom',input_examples:[{market:'discard'}]}]}],
  ['anthropic',[anthropic]],
  ['gemini',{tools:[{functionDeclarations:[gemini]}]}],
  ['gemini',{function_declarations:[gemini]}],
  ['gemini',[{functionDeclarations:[{name:tool.name,parametersJsonSchema:descriptor}]}]],
  ['gemini',{tools:[{function_declarations:[{name:tool.name,parameters_json_schema:descriptor}]}]}]
]
test('real provider formats agree on the synthetic flat input contract',()=>{
  for(const [source,doc] of fixtures){
    const saved=structuredClone(doc)
    assert.deepEqual(readProvider(doc),{tools:[tool],source,review:[],identities:{search_catalogue:'function'}})
    assert.deepEqual(doc,saved)
  }
})
test('returns fresh copies and omits metadata and schema examples',()=>{
  const raw=structuredClone(tool)
  Object.assign(raw,{title:'discard',description:'discard',outputSchema:{type:'object'},annotations:{readOnlyHint:true}})
  Object.assign(raw.inputSchema,{$schema:'https://json-schema.org/draft/2020-12/schema',examples:[{note:'discard'}]})
  Object.assign(raw.inputSchema.properties.market,{description:'discard',default:'discard'})
  const report=readProvider([raw])
  assert.deepEqual(report.tools,[tool])
  assert.ok(!JSON.stringify(report).includes('discard'))
  report.tools[0].inputSchema.properties.market.enum.push('uk')
  report.tools[0].inputSchema.required.pop()
  assert.equal(raw.inputSchema.properties.market.enum.length,2)
  assert.equal(raw.inputSchema.required.length,4)
})
test('matches equivalent providers for downstream coverage and finds a lower maximum',()=>{
  const next=structuredClone(gemini)
  next.parameters.properties.page.maximum=40
  const before=readProvider([chat]),after=readProvider({functionDeclarations:[next]})
  const report=assessCoverage({before:{tools:before.tools},after:{tools:after.tools},calls:[
    {id:'one',name:tool.name,arguments:{page:10,market:'gb',search:'bread',pinned:false}}
  ]})
  assert.equal(report.status,'gaps')
  assert.deepEqual(report.gaps,[{tool:tool.name,field:'page',reason:'value'}])
})
test('OpenAI to Anthropic retains function identity and compares only declared constraints',()=>{
  const optional={type:'object',properties:{size:{type:'integer',minimum:1}}}
  const before=readProvider([{type:'function',name:'lookup',parameters:optional}])
  const after=readProvider([{name:'lookup',input_schema:{...optional,required:['size']}}])
  assert.deepEqual(before.identities,{lookup:'function'})
  assert.deepEqual(before.identities,after.identities)
  // Omitted Responses strict mode can trigger provider-side schema changes.
  // The supplied schema leaves size optional and allows additional fields.
  assert.deepEqual(before.tools[0].inputSchema,{...optional,required:[],additionalProperties:true})
  const report=assessCoverage({before:{tools:before.tools},after:{tools:after.tools},calls:[]})
  assert.deepEqual(report.gaps,[{tool:'lookup',field:'size',reason:'required'}])
})
test('keeps JSON Schema defaults separate from no-argument declarations',()=>{
  const noArgs={type:'object',required:[],properties:{},additionalProperties:false}
  const open={...noArgs,additionalProperties:true}
  assert.deepEqual(readProvider([{name:'now',inputSchema:{type:'object'}}]).tools[0].inputSchema,open)
  assert.deepEqual(readProvider([{type:'function',function:{name:'now'}}]).tools[0].inputSchema,noArgs)
  assert.deepEqual(readProvider({functionDeclarations:[{name:'now'}]}).tools[0].inputSchema,noArgs)
  assert.deepEqual(readProvider([{name:'now',input_schema:{type:'object',additionalProperties:false}}]).tools[0].inputSchema,noArgs)
})
test('never erases unsupported constraints or silently weakens strict schemas',()=>{
  const bad=[
    {name:tool.name,inputSchema:{...descriptor,$schema:'unknown'}},
    {name:tool.name,inputSchema:{...descriptor,required:['missing']}},
    {name:tool.name,inputSchema:{...descriptor,additionalProperties:{type:'number'}}},
    {name:tool.name,inputSchema:{...descriptor,allOf:[{not:{type:'object'}}]}},
    {name:tool.name,inputSchema:{...descriptor,properties:{...descriptor.properties,q:{type:['string','null']}}}},
    {name:tool.name,inputSchema:{...descriptor,properties:{...descriptor.properties,q:{type:'string',pattern:'^[A-Z]'}}}},
    {name:tool.name,inputSchema:{...descriptor,properties:{...descriptor.properties,q:{type:'string',minLength:'1'}}}},
    {name:tool.name,inputSchema:{...descriptor,properties:{...descriptor.properties,q:{type:'array',items:{type:'integer'}}}}},
    {name:tool.name,inputSchema:{...descriptor,properties:{...descriptor.properties,q:{type:'string',enum:['not supported']}}}},
    {...responses,parameters:{...descriptor,required:['page']}},
    {...responses,parameters:{...descriptor,additionalProperties:true}},
    {...responses,strict:'false'}, {...responses,parameters:null},
    {...chat,parameters:descriptor},{...tool,name:'constructor'},
    {...anthropic,type:'computer'},{...anthropic,input_schema:{type:'object',additionalProperties:null}},
    {...tool,inputSchema:{...descriptor,properties:JSON.parse('{"__proto__":{"type":"integer"}}')}}
  ]
  for(const item of bad){
    const out=readProvider([item])
    assert.deepEqual(out.tools,[])
    assert.deepEqual(out.review,[{index:1,reason:'unsupported_declaration'}])
  }
  for(const item of [{...gemini,parametersJsonSchema:descriptor},
    {...gemini,parameters:{...gemini.parameters,nullable:true}},
    {...gemini,parameters:{...gemini.parameters,properties:{...gemini.parameters.properties,search:{type:'STRING',minLength:'1.5'}}}},
    {name:gemini.name,parametersJsonSchema:gemini.parameters}]){
    assert.deepEqual(readProvider({functionDeclarations:[item]}).tools,[])
  }
})
test('rejects ambiguous envelopes, histories, incomplete results and malformed data',()=>{
  const docs=[
    null,[],{}, {tools:[]}, {tools:[tool],nextCursor:'more'}, {tools:[chat],messages:[]},
    {input:'discard',tools:[responses]}, {tools:[tool],contents:[]},
    {jsonrpc:'2.0',id:1,result:{tools:[tool]},error:{message:'discard'}},
    {jsonrpc:'2.0',id:1,result:{tools:[responses]}},
    {result:{tools:[tool]}},[{type:'builtin'}],[tool,chat],[tool,anthropic],
    [{...tool,input_schema:descriptor}],[{functionDeclarations:[gemini],unknown:true}],
    {functionDeclarations:[gemini],function_declarations:[gemini]},
    {functionDeclarations:[]}, {tools:new Array(65).fill(tool)},[null],
    {tools:[tool],_meta:{annotation:'x'.repeat(1048577)}}
  ]
  const loop={tools:[tool]}
  loop._meta=loop
  for(const doc of [...docs,loop])assert.throws(()=>readProvider(doc),e=>e instanceof TypeError&&!e.message.includes('discard'))
})
test('keeps indices stable, excludes both duplicates and preserves valid siblings',()=>{
  const x=readProvider([{functionDeclarations:[gemini,{name:'other'}]},{function_declarations:[gemini]}])
  assert.deepEqual(x.review,[{index:1,reason:'duplicate_name'},{index:3,reason:'duplicate_name'}])
  assert.deepEqual(x.identities,{other:'function'})
  const y=readProvider([chat,{type:'file_search'},{...responses,name:'other'}])
  assert.deepEqual(y.review,[{index:2,reason:'unsupported_declaration'}])
  assert.deepEqual(y.tools.map(x=>x.name),[tool.name,'other'])
})
