const express = require('express');
const bodyParser = require('body-parser');
const fetch = require('node-fetch');
const cors = require('cors');
const fs = require('fs');
require('dotenv').config();
const app = express();
app.use(cors());
app.use(bodyParser.json({limit:'2mb'}));
app.use(express.static('public'));

function splitSentences(text){
  return text
    .replace(/\n+/g,' ')
    .split(/(?<=[.!?])\s+/)
    .map(s=>s.trim())
    .filter(Boolean);
}

function heuristicScore(sentence){
  const words = sentence.split(/\s+/).filter(Boolean);
  if(words.length===0) return 0;
  const avgLen = words.reduce((s,w)=>s+w.length,0)/words.length;
  const stopwords = ['the','is','and','of','in','to','a','that','it','for','on','with','as','are','this'];
  const swCount = words.filter(w=>stopwords.includes(w.toLowerCase())).length;
  const swRatio = swCount/words.length;
  const punctRatio = (sentence.match(/[,:;()\\-\\–]/g)||[]).length/Math.max(1,words.length);
  let score = 0;
  score += Math.max(0, (avgLen-4)/8)*0.5;
  score += Math.max(0, swRatio-0.25)*0.4;
  score += Math.max(0, punctRatio-0.1)*0.3;
  score = Math.min(1, score);
  return Math.round(score*100)/100;
}

function reasonFor(sentence){
  const score = heuristicScore(sentence);
  if(score<0.3) return 'natural phrasing';
  if(score<0.55) return 'some formal patterns';
  return 'likely AI-like: uniform style or repetitions';
}

function humanizeSuggestions(sentence){
  const contractions = [
    [" do not "," don't "],
    [" does not "," doesn't "],
    [" is not "," isn't "],
    [" cannot "," can't "],
    [" I am "," I'm "]
  ];
  const simpler = sentence.replace(/\bTherefore\b/g,'So').replace(/\bFurthermore\b/g,'Also').replace(/\bHowever\b/g,'But');
  let c1 = simpler;
  contractions.forEach(([a,b])=>{ c1 = c1.replace(new RegExp(a,'gi'),b); });
  const c2 = 'Personally, ' + sentence.charAt(0).toLowerCase() + sentence.slice(1);
  const c3 = sentence.length>80 ? sentence.slice(0, Math.max(40, Math.floor(sentence.length*0.6))) + '...' : sentence + ' — for example.';
  return [c1, c2, c3].filter(Boolean);
}

async function callIsgen(text){
  const key = process.env.ISGEN_RAPIDAPI_KEY;
  const host = process.env.ISGEN_RAPIDAPI_HOST || 'ai-detection4.p.rapidapi.com';
  if(!key) throw new Error('no-key');
  const url = `https://${host}/detect`;
  const resp = await fetch(url,{
    method:'POST',
    headers:{
      'content-type':'application/json',
      'x-rapidapi-key': key,
      'x-rapidapi-host': host
    },
    body: JSON.stringify({text})
  });
  if(!resp.ok) throw new Error('isgen error');
  return resp.json();
}

app.post('/api/check', async (req,res)=>{
  const {text=''} = req.body;
  if(!text) return res.json({pass:true,score:0,flagged:[]});
  try{
    if(process.env.ISGEN_RAPIDAPI_KEY){
      const r = await callIsgen(text);
      return res.json({from:'isgen',raw:r});
    }
  }catch(e){ }
  const sents = splitSentences(text);
  const flagged = sents.map((s,idx)=>{
    const score = heuristicScore(s);
    return {id:idx,text:s,score,reason:reasonFor(s),suggestions:humanizeSuggestions(s)};
  }).filter(f=>f.score>=0.45);
  const overall = Math.round((sents.reduce((a,s)=>a+heuristicScore(s),0)/Math.max(1,sents.length))*100)/100;
  res.json({from:'heuristic',pass:overall<0.5,score:overall,flagged});
});

app.post('/api/humanize', async (req,res)=>{
  const {sentence=''} = req.body;
  if(!sentence) return res.json({ok:false});
  const suggestions = humanizeSuggestions(sentence);
  res.json({ok:true,suggestions});
});

app.get('/api/examples', (req,res)=>{
  try{
    const raw = fs.readFileSync(__dirname + '/data/examples.json','utf8');
    const j = JSON.parse(raw);
    res.json(j);
  }catch(e){
    res.status(500).json({error:'cannot read examples'});
  }
});

const port = process.env.PORT||8011;
app.listen(port, ()=>console.log('server listening',port));
