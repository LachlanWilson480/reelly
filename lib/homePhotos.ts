// Photos on the homepage. Files live in public/home. All are from Unsplash and free to use under the Unsplash License.
// To swap one, put a new file in public/home and change the src here.
export type HomePhoto = { src: string; alt: string; credit: string }

export const HERO_FILMING: HomePhoto = { src: '/home/hero-filming.jpg', alt: 'A woman filming herself on a phone set up on a tripod at home', credit: '' }
export const HERO_SCREEN: HomePhoto = { src: '/home/hero-screen.jpg', alt: 'A hairdresser talking to the camera in her salon', credit: '' }

// Each tile links to that business type's reel ideas page
export const BUSINESS_TILES: (HomePhoto & { label: string; href: string })[] = [
  { label: 'Cafes', href: '/reel-ideas/cafes', src: '/home/cafe.jpg', alt: 'A barista pouring latte art', credit: '' },
  { label: 'Hair and beauty', href: '/reel-ideas/hair-salons', src: '/home/salon.jpg', alt: 'A hairdresser blow drying a client’s hair', credit: '' },
  { label: 'Barbers', href: '/reel-ideas/barbers', src: '/home/barber.jpg', alt: 'A barber cutting a client’s hair', credit: '' },
  { label: 'Florists', href: '/reel-ideas/florists', src: '/home/florist.jpg', alt: 'A florist working in her flower shop', credit: '' },
  { label: 'Tradies', href: '/reel-ideas/tradies', src: '/home/tradie.jpg', alt: 'A tradie using a drill on timber', credit: '' },
  { label: 'Makers and markets', href: '/reel-ideas/makers-and-market-stalls', src: '/home/market.jpg', alt: 'Shoppers at an outdoor art and craft market', credit: '' },
]

export const STEP_PHOTOS: HomePhoto[] = [
  { src: '/home/step-setup.jpg', alt: 'A small business owner on the phone at her laptop', credit: '' },
  { src: '/home/step-film.jpg', alt: 'A business owner filming in her kitchen', credit: '' },
  { src: '/home/step-post.jpg', alt: 'Scrolling through posts on a phone', credit: '' },
]

export const FINAL_PHOTO: HomePhoto = { src: '/home/final.jpg', alt: 'A hairdresser laughing with her client', credit: '' }
