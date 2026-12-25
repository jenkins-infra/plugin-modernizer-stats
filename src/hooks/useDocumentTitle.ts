import { useEffect } from 'react';

const APP_TITLE = 'Jenkins Plugin Modernizer Stats';

export function useDocumentTitle(pageTitle?: string) {
  useEffect(() => {
    const previousTitle = document.title;
    const nextTitle = pageTitle ? `${pageTitle} | ${APP_TITLE}` : APP_TITLE;
    document.title = nextTitle;
    return () => {
      if (document.title === nextTitle) document.title = previousTitle;
    };
  }, [pageTitle]);
}
