export type KeyboardFocusToken={pointer:number;focus:number};
let pointer=0,focus=0;
window.addEventListener('pointerdown',()=>{pointer++;},true);
window.addEventListener('blur',()=>{pointer++;});
document.addEventListener('focusin',event=>{if(event.target!==document.body&&event.target!==document.documentElement)focus++;},true);
export function keyboardFocusToken():KeyboardFocusToken|null {
  return document.activeElement?.matches(':focus-visible')?{pointer,focus}:null;
}
export function canRestoreKeyboardFocus(token:KeyboardFocusToken,target?:Element|null) {
  const current=document.activeElement;
  return token.pointer===pointer&&token.focus===focus&&(!current||current===document.body||current===document.documentElement||current===target||!!current.closest('main[hidden]'));
}
