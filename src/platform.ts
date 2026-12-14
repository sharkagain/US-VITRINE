type Telegram={ready:()=>void;expand:()=>void;openTelegramLink:(url:string)=>void;HapticFeedback?:{impactOccurred:(style:'light')=>void};initData?:string;BackButton?:{show:()=>void;hide:()=>void;onClick:(fn:()=>void)=>void;offClick:(fn:()=>void)=>void}};
declare global {interface Window{Telegram?:{WebApp?:Telegram}} interface ImportMeta{env:Record<string,string|undefined>}}
export const telegram=()=>window.Telegram?.WebApp;
export const haptic=()=>{try{telegram()?.HapticFeedback?.impactOccurred('light')}catch{/* Unsupported clients stay usable. */}};
export const manager=(import.meta.env.VITE_TELEGRAM_MANAGER??'').replace(/^@/,'');
export const managerConfigured=/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(manager);
