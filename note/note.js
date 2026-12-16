'use strict';
const bar=document.querySelector('.modes');
function showPhase(key){
  for(const b of bar.querySelectorAll('button')){
    const active=b.dataset.show===key;
    b.setAttribute('aria-pressed',String(active));
    document.getElementById(b.dataset.show).hidden=!active;
  }
}
for(const b of bar.querySelectorAll('button'))b.addEventListener('click',()=>showPhase(b.dataset.show));
showPhase('in');
bar.hidden=false;
