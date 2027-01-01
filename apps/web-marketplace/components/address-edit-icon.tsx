"use client";
import styles from "./checkout-address.module.css";
export function AddressEditIcon({label,onClick,disabled=false,expanded,controls}:{label:string;onClick:()=>void;disabled?:boolean;expanded?:boolean;controls?:string}){
 return <button type="button" className={styles.iconButton} aria-label={label} title={label}
  disabled={disabled} aria-expanded={expanded} aria-controls={controls} onClick={onClick}>
  <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
   <path d="M13.5 6.5l4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12L4 20Z"/><path d="M12 20h8"/>
  </svg>
 </button>;
}
