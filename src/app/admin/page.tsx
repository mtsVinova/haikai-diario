import type { Metadata } from "next";
import Curadoria from "./Curadoria";
export const metadata:Metadata={title:"Curadoria privada",robots:{index:false,follow:false}};
export default function Page(){return <Curadoria/>;}
