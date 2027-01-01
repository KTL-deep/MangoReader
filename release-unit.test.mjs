import assert from 'node:assert/strict';
import {sortedShelf,normalizeShelfSort} from './library-sort.js';
import {matchesReadingFilter,readingStatus,pdfReadingProgress,displayedProgress} from './reading-progress.js';
const books=[{id:'a',title:'Книга 10',author:'Борис',addedAt:2,lastRead:1,readPct:99.9},{id:'b',title:'Книга 2',author:'Анна',addedAt:1,lastRead:2,readPct:0},{id:'c',title:'Ёлка',author:'',readPct:100}];
const ids=(field,direction)=>sortedShelf(books,{field,direction}).map(x=>x.id);
assert.deepEqual(ids('title','asc'),['c','b','a']);
assert.deepEqual(ids('title','desc'),['a','b','c']);
assert.deepEqual(ids('author','asc'),['b','a','c']);assert.deepEqual(ids('author','desc'),['a','b','c']);
assert.deepEqual(ids('addedAt','asc'),['b','a','c']);assert.deepEqual(ids('addedAt','desc'),['a','b','c']);
assert.deepEqual(ids('lastRead','desc'),['b','a','c']);assert.deepEqual(ids('readPct','desc'),['c','a','b']);
assert.deepEqual(normalizeShelfSort({field:'__proto__',direction:'invalid'}),{field:'title',direction:'asc'});
assert.equal(readingStatus({readPct:0,lastRead:999}),'');
assert.equal(readingStatus({readPct:0,leaf:{spread:0,p:0,c:10}}),'');
assert.equal(readingStatus({readPct:0,leaf:{spread:1}}),'Читаю');
assert.equal(readingStatus({readPct:0.1}),'Читаю');
assert.equal(readingStatus({readPct:99.9}),'Читаю');
assert.equal(readingStatus({readPct:100}),'Прочитано');
assert.equal(matchesReadingFilter({readPct:0},'Читаю'),false);
assert.equal(pdfReadingProgress(199,201),99);assert.equal(pdfReadingProgress(200,201),100);
assert.equal(pdfReadingProgress(0,1),0);assert.equal(displayedProgress(99.9),99);
for(const readPct of [0,0.1,50,100]){
 assert.ok(matchesReadingFilter({state:'Отложено',readPct},'Отложено'));
 assert.equal(matchesReadingFilter({state:'Читаю',readPct},'Отложено'),false);
}
assert.ok(matchesReadingFilter({state:'Отложено',readPct:30},'Читаю'));
console.log('PASS shelf sorting, actual progress and explicit deferred status');
