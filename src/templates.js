"use strict";
// Modèles métier : un fichier de données qui pré-remplit vocabulaire, horaires et services.
const WEEK = [1, 2, 3, 4, 5];
const TEMPLATES = [
  { id: "conseil", name: "Conseil et coaching", description: "Premier échange gratuit, séance individuelle, séance de suivi — en visio ou au cabinet.",
    vocab: { client: "client", appointment: "rendez-vous", provider: "consultant" }, hours: [{ days: WEEK, start: "09:00", end: "12:30" }, { days: WEEK, start: "14:00", end: "18:00" }],
    services: [
      { name: "Premier échange (gratuit)", duration_min: 20, price_cents: 0, location: "visio", visio_mode: "jitsi", description: "Faisons connaissance et cadrons votre besoin.", questions: [{ id: "motif", label: "Quel est votre besoin ?", type: "textarea", required: true }] },
      { name: "Séance individuelle", duration_min: 60, price_cents: 8000, location: "onsite", buffer_after: 10, description: "Séance de travail d'une heure." },
      { name: "Séance de suivi", duration_min: 30, price_cents: 4500, location: "visio", visio_mode: "jitsi", buffer_after: 5 },
    ] },
  { id: "beaute", name: "Coiffure et beauté", description: "Prestations courtes avec temps de préparation, plusieurs postes de travail possibles.",
    vocab: { client: "client", appointment: "rendez-vous", provider: "salon" }, hours: [{ days: [2, 3, 4, 5], start: "09:00", end: "12:30" }, { days: [2, 3, 4, 5], start: "14:00", end: "19:00" }, { days: [6], start: "09:00", end: "17:00" }],
    services: [
      { name: "Coupe", duration_min: 45, price_cents: 3500, location: "onsite", buffer_after: 10, require_phone: 1, questions: [{ id: "cheveux", label: "Longueur des cheveux", type: "select", options: ["Courts", "Mi-longs", "Longs"], required: false }] },
      { name: "Coloration", duration_min: 120, price_cents: 8500, location: "onsite", buffer_after: 15, require_phone: 1 },
      { name: "Soin", duration_min: 30, price_cents: 2500, location: "onsite", buffer_after: 5 },
    ] },
  { id: "sante", name: "Santé et bien-être", description: "Consultations régulières avec rappels. Aucun motif médical n'est jamais écrit dans les e-mails.",
    vocab: { client: "patient", appointment: "consultation", provider: "praticien" }, hours: [{ days: WEEK, start: "08:30", end: "12:00" }, { days: WEEK, start: "14:00", end: "18:30" }],
    services: [
      { name: "Première consultation", duration_min: 45, price_cents: 6000, location: "onsite", buffer_after: 10, require_phone: 1, min_notice_min: 480 },
      { name: "Consultation de suivi", duration_min: 30, price_cents: 5000, location: "onsite", buffer_after: 5, require_phone: 1 },
      { name: "Téléconsultation", duration_min: 20, price_cents: 3500, location: "visio", visio_mode: "jitsi" },
    ] },
  { id: "formation", name: "Formation et ateliers", description: "Sessions collectives avec jauge, plus un entretien individuel.",
    vocab: { client: "participant", appointment: "session", provider: "formateur" }, hours: [{ days: [2, 4], start: "09:00", end: "17:00" }],
    services: [
      { name: "Atelier collectif", duration_min: 120, price_cents: 3000, location: "onsite", capacity: 8, step_min: 120, description: "Atelier de groupe, 8 places." },
      { name: "Entretien individuel", duration_min: 30, price_cents: 0, location: "visio", visio_mode: "jitsi" },
    ] },
  { id: "domicile", name: "Artisan et services à domicile", description: "Interventions chez le client, avec marge de trajet entre deux rendez-vous.",
    vocab: { client: "client", appointment: "intervention", provider: "technicien" }, hours: [{ days: WEEK, start: "08:00", end: "12:00" }, { days: WEEK, start: "13:30", end: "17:30" }],
    services: [
      { name: "Devis à domicile", duration_min: 45, price_cents: 0, location: "customer", buffer_before: 20, buffer_after: 20, require_phone: 1, questions: [{ id: "adresse", label: "Adresse de l'intervention", type: "text", required: true }, { id: "besoin", label: "Nature des travaux", type: "textarea", required: true }] },
      { name: "Intervention", duration_min: 120, price_cents: 0, location: "customer", buffer_before: 20, buffer_after: 20, require_phone: 1, questions: [{ id: "adresse", label: "Adresse de l'intervention", type: "text", required: true }] },
    ] },
  { id: "association", name: "Association et salles", description: "Réservation de salles et de matériel avec ressources partagées.",
    vocab: { client: "adhérent", appointment: "réservation", provider: "association" }, hours: [{ days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "21:00" }],
    resources: [{ name: "Grande salle", kind: "room" }, { name: "Petite salle", kind: "room" }],
    services: [
      { name: "Réservation de salle (1 h)", duration_min: 60, price_cents: 0, location: "onsite", min_notice_min: 1440 },
      { name: "Réservation de salle (demi-journée)", duration_min: 240, price_cents: 0, location: "onsite", step_min: 60, min_notice_min: 2880 },
    ] },
];
module.exports = { TEMPLATES };
