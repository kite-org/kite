import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import en from './locales/en.json'
import zh from './locales/zh.json'

const resources = {
  en: {
    translation: en,
  },
  zh: {
    translation: zh,
  },
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    debug: false,

    interpolation: {
      escapeValue: false,
    },

    detection: {
      order: ['localStorage'],
      caches: ['localStorage'],
    },
  })

const syncDocumentLang = (lng?: string) => {
  if (typeof document !== 'undefined' && lng) {
    document.documentElement.lang = lng
  }
}

syncDocumentLang(i18n.resolvedLanguage || i18n.language)
i18n.on('languageChanged', syncDocumentLang)

export default i18n
