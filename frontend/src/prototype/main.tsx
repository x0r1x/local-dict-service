import React from "react";
import ReactDOM from "react-dom/client";
import { PrototypeApp } from "./PrototypeApp";
import "../app/styles.css";

const savedTheme = localStorage.getItem("dict-theme");
document.documentElement.classList.toggle("dark", savedTheme === "dark");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <PrototypeApp />
  </React.StrictMode>,
);
