// Pop-ups em etapas: uma decisão por vez, com navegação livre entre as etapas já visitadas.
function createSteps(form,{nav,back,next,save,steps,onShow}){
 let current=0,isNew=true;
 const usable=()=>steps.map((step,index)=>({...step,index})).filter(step=>!step.skip?.());
 function render(){
  const list=usable(),position=list.findIndex(step=>step.index===current);
  steps.forEach((step,index)=>{for(const element of step.elements)element.hidden=index!==current;});
  nav.replaceChildren(...list.map((step,order)=>{const item=node('button',undefined,'step-tab');item.type='button';item.append(node('span',String(order+1),'step-number'),node('span',step.title));item.setAttribute('aria-current',step.index===current?'step':'false');item.classList.toggle('done',order<position);item.addEventListener('click',()=>go(step.index));return item;}));
  back.hidden=position<=0;next.hidden=position>=list.length-1;save.hidden=isNew&&position<list.length-1;
  next.classList.toggle('secondary',!save.hidden);onShow?.(current);
 }
 function firstInvalid(limit){
  for(const step of usable().filter(item=>item.index<=limit)){
   const field=step.elements.flatMap(element=>[...element.querySelectorAll('input,select,textarea')]).find(input=>input.willValidate&&!input.disabled&&!input.closest('[data-ignore-validation]')&&!input.checkValidity());
   if(field)return {field,index:step.index};
   const message=step.check?.();if(message)return {message,index:step.index};
  }
  return null;
 }
 function show(index){current=index;render();form.querySelector('[data-steps-body]')?.scrollTo({top:0});}
 function reveal(problem){show(problem.index);if(problem.field){for(let box=problem.field.closest('details');box;box=box.parentElement.closest('details'))box.open=true;problem.reveal?.();problem.field.reportValidity();}return problem.message||'';}
 // Voltar é sempre livre; avançar exige que o que ficou para trás esteja preenchido.
 function go(index){const notice=form.querySelector('[data-steps-notice]');notice.textContent='';if(index>current){const problem=firstInvalid(index-1);if(problem){notice.textContent=reveal(problem);return;}}show(index);}
 const move=direction=>{const list=usable(),target=list[list.findIndex(step=>step.index===current)+direction];if(target)go(target.index);};
 back.addEventListener('click',()=>move(-1));next.addEventListener('click',()=>move(1));
 return {start(created,index=0){isNew=created;show(index);},go,show,render,validate(){const problem=firstInvalid(steps.length-1);if(!problem)return true;form.querySelector('[data-steps-notice]').textContent=reveal(problem);return false;}};
}
