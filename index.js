const puppeteer = require('puppeteer');
const process = require('process');
const fetch = require('node-fetch');
const ics = require('ics');
const util = require('util');
const fs = require('fs');

const getDogtopiaToken = async (email, password) => {
  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto('https://dashboard.dogtopia.com/');
  await page.locator('input#email').fill(email);
  await page.locator('input#password').fill(password);
  await page.locator('button[type="submit"]').click();

  await page.waitForSelector('ul#pills-tab');

  const { token } = await page.evaluate(() => Object.assign({}, window.localStorage));

  await browser.close();
  
  return token;
};

const getAllLocations = async token => {
  const locationRes = await fetch('https://api.dogtopia.com/location/getAllLocation', {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  return (await locationRes.json()).responseData;
};

const getAllDogs = async (email, token, userId) => {
  const body = {
    userId,
    locationID: ''
  };

  const dogResponse = await fetch('https://api.dogtopia.com/user/getDogProfile', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Data: email,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!dogResponse.ok) {
    console.error('Dog Response Error');
    console.error(await dogResponse.text());
    process.exit(1);
  }

  const dogInfo = await dogResponse.json();
  return dogInfo.responseData.map(it => it.dogId);
}

const getAllAppointments = async (email, token, userId, petIds) => {
  const endpoint = 'https://api.dogtopia.com/appointment/getAllAppointment';

  const body = {
    userId,
    recordTypeName: "All",
    petId: petIds,
    appointmentType: "upcoming",
    startDate: "",
    endDate: "",
    limit: 200,
    offset: 0
  };

  const upcomingResponse = await fetch(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      Authorization: `Bearer ${token}`,
      Data: email,
      'Content-Type': 'application/json'
    }
  });

  if (!upcomingResponse.ok) {
    console.error(':(');
    console.error(upcomingResponse.status);
    console.error(await upcomingResponse.text());
    return;
  }

  const { responseData: { appointment: upcomingAppts } } = await upcomingResponse.json();

  const pastResponse = await fetch(endpoint, {
    body: JSON.stringify({
      ...body,
      appointmentType: 'past'
    }),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Data: email
    },
    method: 'POST'
  });

  if (!pastResponse.ok) {
    console.error(':( past');
    console.error(pastResponse.status);
    console.error(await pastResponse.text());
    return;
  }

  const { responseData: { appointment: pastAppts } } = await pastResponse.json();

  return [...pastAppts, ...upcomingAppts];
};

const generateEventData = (locations, apptData) => {
  const rawStartHour = parseInt(apptData.requestedDateTime.split(':')[0]);
  const rawStartAm = apptData.requestedDateTime.includes('AM');
  const realStartHour = rawStartHour === 12 ? (rawStartAm ? 0 : 12) : (rawStartAm ? rawStartHour : rawStartHour + 12);
  const startMinutes = parseInt(apptData.requestedDateTime.split(':')[1].split(' ')[0]);
  const start = [...apptData.actualAppointmentDate.split('-').map(it => parseInt(it)), realStartHour, startMinutes];
  
  const rawEndHour = parseInt(apptData.plannedPickup.split(':')[0]);
  const rawEndAm = apptData.plannedPickup.includes('AM');
  const realEndHour = rawEndHour === 12 ? (rawEndAm ? 0 : 12) : (rawEndAm ? rawEndHour : rawEndHour + 12);
  const endMinutes = parseInt(apptData.plannedPickup.split(':')[1].split(' ')[0]);
  const end = [...apptData.actualAppointmentDate.split('-').map(it => parseInt(it)), realEndHour, endMinutes];

  const title = `${apptData.petNameDisplay} ${apptData.recordTypeName}`;
  const busyStatus = 'FREE';

  const realLoc = locations.find(it => it.slug === apptData.slug);
  let geo = undefined;
  if (realLoc && realLoc.storeInfo.locationAddressInfo && Array.isArray(realLoc.storeInfo.locationAddressInfo) && realLoc.storeInfo.locationAddressInfo > 0) {
    geo = {
      lat: parseFloat(realLoc.storeInfo.locationAddressInfo[0].locationCoordinates.latitude),
      long: parseFloat(realLoc.storeInfo.locationAddressInfo[0].locationCoordinates.longitude)
    };
  }

  const location = `Dogtopia of ${apptData.daycareName}`;

  const status = {
    'Requested': 'TENTATIVE',
    'Approved': 'CONFIRMED',
    'No Show': 'CANCELLED'
  }[apptData.appointmentStatus];

  return {
    start,
    end,
    title,
    busyStatus,
    geo,
    location,
    status
  };
};

const main = async () => {
  const token = await getDogtopiaToken(process.env.DOGTOPIA_EMAIL, process.env.DOGTOPIA_PASSWORD);
  const dogIds = await getAllDogs(process.env.DOGTOPIA_EMAIL, token, process.env.DOGTOPIA_USER_ID);
  const appts = await getAllAppointments(process.env.DOGTOPIA_EMAIL, token, process.env.DOGTOPIA_USER_ID, dogIds);
  
  const locations = await getAllLocations(token);

  const eventData = appts.map(generateEventData.bind(null, locations));
  const icsData = await (util.promisify(ics.createEvents)(eventData));

  await fs.promises.writeFile('dogtopia.ics', icsData, { encoding: 'utf-8' });
};

main();
