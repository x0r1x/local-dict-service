import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "@/app/App";
import "./styles.css";

const savedTheme = localStorage.getItem("dict-theme");
document.documentElement.classList.toggle("dark", savedTheme === "dark");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
